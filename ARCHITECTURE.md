# CanCAD v2 — Architecture (Tinkercad-replacement target)

Goal: a browser CAD app that can fully replace Tinkercad for everyday 3D-print modeling:
drop shapes on a workplane, size them in mm, mark them Solid or Hole, Group them (CSG),
align/mirror/duplicate, and export STL/OBJ/3MF for printing.

## Conventions (non-negotiable)
- **Units:** millimetres. **Z is up.** The workplane is the XY plane at z = 0.
- **Rotation** stored in **degrees**, XYZ Euler order.
- A shape's local origin is the **center of its bounding box footprint at its bottom** (x/y centered, z = 0 at the base).
  A freshly added shape therefore sits *on* the workplane.
- Shapes are defined by `size: [w, d, h]` (X, Y, Z extent in mm) — **not** by scale. Generators must output geometry
  whose bounding box is exactly `size` (before rotation), base at z = 0, centered in X/Y.
- **All solid geometry goes through manifold-3d** (`src/geometry/kernel.ts`). Never hand-roll CSG. The legacy
  `src/core/*` Rust CSG and `src/legacy/` are not used by v2.
- State lives in **one zustand store** (`src/model/store.ts`). React components and the viewport read from it and
  call its actions. No component keeps its own copy of the document.
- The document (`Doc`) is plain JSON-serializable data. No class instances, no THREE objects in it.

## Directory layout
```
src/
  model/
    types.ts        Doc / Node / ShapeKind / FilletFeature types (the contract — change only with orchestrator approval)
    store.ts        zustand store: doc, selection, clipboard, history (undo/redo), all mutating actions
    ops.ts          pure doc → doc functions (group, ungroup, align, mirror, duplicate…) used by store
    ids.ts          id generation
  geometry/
    kernel.ts       initKernel() (async wasm load), getManifold(), toBufferGeometry(manifold), transforms
    shapes/         one file per ShapeKind: export const def: ShapeDef  (see types.ts)
    shapes/index.ts registry: SHAPES: Record<ShapeKind, ShapeDef>
    evaluate.ts     evaluateNode(doc, id) → Manifold in world space; groups = union(solids) − union(holes); cached
    brepRouting.ts  requestBrepMesh(doc, id) → MeshAsset | null — cache + dedupe + in-flight dedupe for B-rep fillets
    brepStore.ts    zustand store: version, pending count, per-node errors
    fillet.ts       roundedPrism() — manifold-based edge rounding for extruded profiles (legacy, shape params)
  viewport/
    Viewport.tsx    React wrapper; owns the THREE renderer
    scene.ts        Z-up scene, lights, workplane grid (mm), camera + OrbitControls, view presets
    selection.ts    raycast pick, shift-multi-select, marquee select
    gizmo.ts        TransformControls + snap; drag-on-workplane move
    keyboard.ts     Global keyboard shortcuts (move/rotate gizmo, workplane tool, ruler tool, nudge, drop…)
  ui/
    App.tsx         layout: Toolbar (top), Viewport (center), ShapeLibrary + Inspector (right), Outliner (left)
    Toolbar.tsx  ShapeLibrary.tsx  Inspector.tsx  Outliner.tsx  ShortcutHelp.tsx  …
  brep/
    api.ts          BrepApi interface: supported(), mesh(), edges(), step()
    index.ts        createBrepApi() — browser (worker) + createNodeBrepApi() — node (direct)
    protocol.ts     Message protocol: Recipe, FilletOp, EdgeSelector, EdgeInfo, SpikeReport
    worker.ts       OpenCascade Web Worker (init, build, edges, status)
    client.ts       Lazy worker client: brepStatus, brepBuild, brepEdges, brepStep
    core.ts         OC init, buildMesh, listEdges, exportStep (shared between worker and node impl)
    recipe.ts       buildRecipe(doc, id) — Doc subtree → B-rep Recipe; brepSupport(); supported/unsupported kinds
    edgeRefs.ts     EdgeRef helpers
  io/
    stl.ts          STL binary/ASCII reader & writer
    obj.ts          OBJ reader & writer
    threemf.ts      3MF reader & writer
    project.ts      CanCAD project (JSON) serialize / parse
    exportDoc.ts    exportDoc(doc, format) → Blob — STL, OBJ, 3MF, STEP, per-part ZIP
    zip.ts          writeZip() — STORE-only ZIP builder (no deps)
    svg.ts          SVG import: parseSVGToContours → MeshAsset
    browser.ts      pickFile(), downloadBlob()
    autosave.ts     LocalStorage autosave
examples/           JSON design examples (gearPair, ring, phoneStand, keychain, organizer, halfPipe)
tests/              vitest unit tests (pure modules: ops, shapes, evaluate, io, brep)
e2e/                playwright scripts (scripts/shot.mjs harness, acceptance/*.mjs scenarios)
scripts/            verify-deploy.sh, shot.mjs, e2e.sh, brep-smoke.mjs
```

## Group / Hole semantics (Tinkercad-compatible)
- Every node has `hole: boolean`. Holes render as translucent grey striped/ghost material when not grouped.
- `group(ids)` creates a GroupNode whose children are those ids. Its geometry is
  `union(children where !hole) − union(children where hole)`. A group can itself be a hole.
- A group with only holes produces empty geometry (still selectable via its children's bbox).
- `ungroup(id)` restores children to the parent, baking the group's transform into each child.
- Group transform composes with child transforms (child world = group world × child local).

## Undo/redo
Snapshot-based: each mutating store action pushes the previous `Doc` onto `past` (cap 200) and clears `future`.
Continuous interactions (gizmo drag) call `beginInteraction()` / `endInteraction()` so one drag = one undo step.

## Verification loop (every change)
```
npx tsc --noEmit && npx vitest run && npm run build
scripts/verify-deploy.sh            # rebuild + serve dist on :5173
node scripts/shot.mjs shots/x.png   # headless screenshot (WebGL via SwiftShader); prints console errors
STEPS=/path/steps.mjs node scripts/shot.mjs shots/x.png   # run scripted UI steps first
```
The in-app browser pane has no WebGL; use the Playwright harness for visual checks.

---

## B-rep fillets

### Data model

- **`NodeBase.fillets`** — optional `FilletFeature[]` on any `DocNode`. Each feature stores:
  - `id` — unique string
  - `edges` — `FilletEdges`: one of `{kind: 'all'}`, `{kind: 'top'}`, `{kind: 'bottom'}`, `{kind: 'vertical'}`, or `{kind: 'refs', refs: EdgeRef[]}` for user-picked edges.
  - `radius` — mm
  - `style` — `'round'` or `'chamfer'`
- **`EdgeRef`** — stable reference to one edge in the node's local frame:
  - For `ShapeNode`: `mid` is **normalized by shape size** (`mid[i] / size[i]`) so the reference survives resizing.
  - For `GroupNode`: `mid` is raw local mm.
  - `dir` is the unit edge direction (sign-insensitive).

### Flow: evaluate → B-rep → mesh

1. **Detect** — in `evaluateWorld` (evaluate.ts), check if a node has `fillets` and the kernel is manifold (which can't fillet).
2. **Placeholder-then-swap** — build and return the unfilleted mesh immediately via the existing manifold pipeline (fast, synchronous). Then call `brepRouting.requestBrepMesh(doc, id)` which hits the OpenCascade worker asynchronously. When the promise resolves, the viewport cache (keyed on `brepStore.version`) refreshes and the filleted mesh replaces the placeholder.
3. **Routing** — `brepRouting.ts` provides:
   - `requestBrepMesh(doc, id)` — returns cached `MeshAsset` immediately, or kicks off the worker build (deduped by subtree content hash) and returns `null`.
   - `flushBrep(doc)` — awaited by export; resolves once every pending fillet build finishes.
   - `subtreeHash(doc, id)` — content hash of the node subtree (including fillets and referenced asset ids).
4. **B-rep API** — `src/brep/api.ts` defines `BrepApi` (supported, mesh, edges, step). The browser implementation (`createBrepApi` in `src/brep/index.ts`) routes through the OpenCascade worker via `client.ts`.
5. **Worker** — `src/brep/worker.ts` runs replicad on top of `replicad-opencascadejs` (OpenCascade wasm). It accepts JSON recipes, builds the shape, applies fillets/chamfers, tessellates back to a triangle mesh, and returns it.
6. **Tessellated mesh → manifold** — the returned `MeshAsset` (positions + indices) is fed back into the manifold pipeline as that node's local geometry. Nodes without fillets never touch OpenCascade.
7. **brepStore.version** — bumps whenever a filleted mesh resolves (or an error occurs), so the viewport / evaluate cache can refresh. `pending` counts in-flight builds; `errors` holds per-node failure messages shown in the Inspector.
8. **Timeouts** — OpenCascade can hang on degenerate fillets, so every worker request has a 20 s timeout; on expiry the worker is terminated and recreated and the request rejects with "Fillet computation timed out — try a smaller radius or fewer edges".
9. **Radius clamp** — before calling OpenCascade, a fillet radius is clamped to 0.49 × the shape's smallest bbox extent (larger radii could hang the kernel); a fillet that still fails rejects with an actionable message ("… failed — try a smaller radius or fewer edges").

### Supported shape kinds (src/brep/recipe.ts)

**Supported:** box, cylinder, sphere, cone, torus, halfSphere, polygon (n-sided prism), star, heart, arrow, gear, tube, text, wedge, roof, roundRoof.

**Unsupported (with reason):**
- `mesh` — imported mesh, not a parametric solid
- `screw` — complex threaded geometry not yet supported
- `nut` — complex threaded geometry not yet supported
- `spring` — helical sweep not yet supported
- `paraboloid` — revolved profile not yet supported
- `icosahedron` — hull geometry not yet supported
- `pyramid` — extrude-with-scale not yet supported

When an unsupported shape is filleted, the Inspector shows the reason (e.g. "imported mesh, not a parametric solid"). If a supported shape has conflicting built-in edge params (filletTop, filletBottom, cornerRadius, edgeStyle), the error says "remove the shape's filletTop param or use edge fillets".

### STEP export

`BrepApi.step(doc, ids)` exports the given top-level nodes as a STEP file (world frame, with all fillets). The worker builds each node's recipe in world frame and calls `exportStep`. Export waits for any pending fillets via `flushBrep(doc)` before writing.

---

## Shell / hollow (`NodeBase.shell`, src/geometry/shell.ts)

`shell?: { thickness, open: 'none'|'top'|'bottom' }` on any node (shape, group, imported mesh). Applied in
`evaluate.ts buildLocal` AFTER fillets, in the node's local frame. Mesh-based so it works on STL imports
(OpenCascade can't, and manifold's minkowskiDifference costs ~1–2 ms per triangle):
Z-ray parity voxelization → exact EDT → binomial smoothing → `Manifold.levelSet` cavity → `solid − cavity`.
Grid: h = thickness/4, coarsened to ≤ 3 M voxels. Outer surface stays exact; flat inner walls exact,
curved ones ≈ +h/4. Timing: 0.2–2 s for 2k–22k-tri STLs, 0.34 s for a 390k-tri STL (thin walls).
`open` marks everything beyond that face as inside so the cavity breaks through (cup / tray).
A shelled CHILD inside a filleted group is rejected by brepSupport (the recipe can't express it).
The local-geometry cache ignores the node's own transform/name/color, so dragging never re-shells.
**Async:** in the browser the shell runs in `shellWorker.ts` via `shellRouting.ts` (placeholder-then-swap like B-rep:
the solid shows until the job lands; jobs deduped by the node's local content hash, LRU 24 results, failed keys are
not retried until the part changes). `useShellStore` {version, pending, errors} drives the "Computing shell…" chip;
evaluate/sync fold `shell:version` into hashes of shelled subtrees. Export calls `settleAsyncGeometry(doc)` (fillets
+ shells) first. Without a runner (node/tests) shelling is synchronous. STEP export ignores shells (UI warns).

## Rulers + Canvas size (src/viewport/ruler.ts)

Rulers live on the canvas edges, Tinkercad-style: along the front edge (y = −D/2, X ruler) and the left
edge (x = −W/2, Y ruler), origin at the front-left corner. Tick marks every 10 mm, DOM labels every
50 mm (20 mm on sides ≤ 120 mm), rebuilt when `doc.settings.workplaneSize` changes and re-laid-out on
every render (camera move). Selection shows blue dimension lines from the edges to the combined world
bbox, with editable distance / W-D-H labels (inline number input; Enter applies via `updateNodes` /
`updateNode` = one undo step). The rulers never capture canvas pointer events; visibility is a UI
preference (`localStorage 'cancad:rulers'`, default visible) toggled by R / the toolbar button. The
Toolbar's **Canvas** popover edits `workplaneSize` (W/D, 50–1000 mm) via `store.setSettings` — the grid
rebuilds through `scene.setWorkplane` in sync.ts; the camera is left alone.

## STL / mesh import (src/geometry/meshRepair.ts)

`repairToManifold`: as-is → tolerant weld (1e-4 × diagonal) + drop degenerate/duplicate/back-to-back
triangles → hole fill (boundary edges chained into loops, each ear-clipped in its Newell plane; exact,
gives up on non-manifold boundaries or > 200 loops / > 2000-vertex loops) → voxel remesh (3-axis parity majority vote, smoothed occupancy, levelSet). Overlapping bodies
are unioned (≤ 150k tris, ≤ 400 parts). `lastRepairReport(assetId)` says which path ran; the importer shows a
warning toast for repaired parts.
Import: drag-drop or picker, multiple files, STL/OBJ/3MF/SVG, placed side by side; parts < 8 mm get a
"Scale ×25.4 (was inches)" toast. Autosave is IndexedDB (large STLs fit; localStorage migrated).

## 3MF (src/io/threemf.ts)

Writer follows the 3MF core spec (`<vertices>`/`<triangles v1 v2 v3>`, object ids ≥ 1, basematerials id 1,
3dmodel relationship type). Reader handles DEFLATE, `<components>` across model parts (PrusaSlicer /
Bambu `3D/Objects/*.model`) and row-vector build transforms (translation = last three numbers).

## Organic join (smooth union)

`GroupNode.blend = { radius }` (`src/geometry/blend.ts`). Per solid child: Z-parity voxelization plus two exact EDTs give a signed distance field on a shared grid (h ≈ k/14, ≤ 3 M voxels). The fields are combined with a polynomial smooth max of width k = 1.7 × radius, calibrated so the fillet volume ≈ a true round. The fillet is the level set of (smooth − 0.07k bias), kept only where smooth − plain > eps. The bias tucks the fillet's tangent edges under the exact faces, so seams stay crisp. evaluate.ts unions it onto the plain union of the children, before holes, so non-joint surfaces stay exact. It runs in the shell worker (`blendLocal` in shellRouting.ts, job `op: 'blend'`): placeholder = the hard seam; the result is cached by the group's content hash. `subtreeHasShell` covers blends too, so evaluate/sync re-run on the shell version bump. B-rep fillets refuse blended groups, and STEP export warns.
