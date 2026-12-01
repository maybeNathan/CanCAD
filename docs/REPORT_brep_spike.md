# B-rep Spike Report — replicad / OpenCascade

## What was built

A lazily-loaded Web Worker (`src/brep/worker.ts`) that runs the replicad B-rep kernel on top of `replicad-opencascadejs` (OpenCascade wasm). It accepts JSON recipes describing BoolForge node subtrees (primitives, transforms, groups with fuse/cut, and edge fillets/chamfers), builds the shape, tessellates it back to a triangle mesh, and returns it to the main thread. The main BoolForge bundle is untouched — everything replicad-related lives in the worker chunk.

### Files
- `src/brep/protocol.ts` — message protocol (recipes, edge selectors, replies)
- `src/brep/worker.ts` — the OpenCascade worker (build/edges ops, tessellation, cleanup)
- `src/brep/client.ts` — lazy worker client (`brepBuild`, `brepEdges`, `brepStatus`)
- `src/brep/spike.tsx` + `brep-spike.html` — dev-only multipage spike page (three.js, 3 demos, `window.__spike.done`/`report`)
- `vite.config.ts` — added `spike` multipage entry
- `package.json` — added `replicad` + `replicad-opencascadejs` (^1.2.1)

## Measurements

| Metric | Value |
|---|---|
| **Worker init (cold, headless)** | ~350 ms (OpenCascade wasm load + manifold-3d setup) |
| **Build: filleted box 30×20×10 (top r=3)** | ~82 ms |
| **Build: box−cylinder, chamfered hole (1 mm)** | ~56 ms |
| **Build: cylinder r=10 h=20 (top r=2)** | ~24 ms |
| **replicad_single.wasm** | 22,942,327 bytes raw / **7,232,370 bytes gzip** (~7.2 MB) |
| **Worker JS chunk** (`worker-*.js`) | 407,455 bytes raw / **123,799 bytes gzip** (~124 KB) |
| **Manifold-3d JS chunk** (shared with main) | 710,641 bytes raw / 194,720 bytes gzip |
| **Main bundle** (`main-*.js`) | 1,088,420 bytes raw / **347,185 bytes gzip** |

### Main-bundle impact
**None.** The replicad/OpenCascade code is entirely in the lazily-loaded worker chunk (`worker-*.js`) and the spike page chunk (`spike-*.js`). The main bundle (`main-*.js`, 347 KB gzip) contains zero references to replicad or the worker. (The multipage split also moved the shared manifold-3d JS out of the main entry into its own chunk, so the main entry is actually smaller than the pre-spike single-page `index-*.js` bundle.)

## Numerical verification (run in-page, exposed on `window.__spike.report`)

| Check | Result |
|---|---|
| Filleted box volume < 6000 mm³ (plain box) | **PASS** — 5816.7 mm³ |
| Filleted box volume > theoretical lower bound (6000 − max edge loss) | **PASS** — 5816.7 > 5418.5 |
| Box mesh closed (every edge shared by exactly 2 triangles) | **PASS** |
| Hole box volume < 24000 mm³ (plain box) | **PASS** — 22728.6 mm³ |
| Hole box mesh closed | **PASS** |
| Cylinder mesh closed | **PASS** |

Theoretical max loss for the box (r=3, all top edges): 4 corner quarter-cylinders (π·r²·h = 282.7) + top rim rectangle (perimeter·r² = 300) ≈ 582.7 mm³. Actual loss: 6000 − 5816.7 = 183.3 mm³, well within bounds.

## Screenshot

`shots/brep-spike.png` — three.js scene, Z-up, orbit controls. All three shapes render with visible round fillets/chamfers:
- **Blue box**: top edges filleted r=3 (visibly rounded)
- **Orange box**: cylindrical hole through center, top edge chamfered 1 mm
- **Green cylinder**: top edge filleted r=2

## What worked

- **replicad + replicad-opencascadejs init in a Vite module worker**: `initOC()` → `R.setOC(oc)` → load manifold-3d → `R.setManifold(wasm)`. The wasm is imported via `replicad-opencascadejs/wasm?url` so Vite emits it to `dist/assets` and rewrites the URL.
- **Edge fillets/chamfers with selectors**: `shape.fillet(r, filter)` / `shape.chamfer(r, filter)` with an `EdgeFinder` predicate. Selectors (`all`, `top`, `bottom`, `vertical`, `indices`) filter by edge endpoint positions and the shape's bounding box.
- **Tessellation back to mesh**: `meshShape({tolerance: 0.05, angularTolerance: 0.2})` → `mesh()` → copy `vertices`/`triangles` into owned arrays → dedupe by (x,y,z) → `{positions, indices}`. Must copy BEFORE `shape.delete()` (borrowed memory).
- **Group fuse/cut**: `children[0].fuse(children.slice(1))` then `result.cut(holeUnion)`.
- **Memory cleanup**: every replicad transform (`translate`, `rotate`, `scale`) returns a new shape and consumes the original; the worker tracks ownership and deletes intermediates.

## What didn't work / limitations

- **Torus**: `sketch.revolve()` of an ellipse in replicad 1.2.1 produces a flat/degenerate shape (vol=0). Not supported in the spike.
- **Cone**: no `makeCone`; built via XY-plane revolve around X (`sketch.revolve('X')`) then normalized with `fitToSize`. Only the 'X' revolve axis works reliably.
- **Headless WebGL**: three.js renders black in headless Chromium unless you force `renderer.render()` explicitly after adding meshes (no continuous render loop). Fixed by calling `render` after scene population.

## Integration recommendation

### How to represent a "fillet feature" node in the Doc (`src/model/types.ts`)

Add an optional `fillets` array to the node (or a dedicated feature node):

```ts
interface FilletFeature {
  edges: EdgeSelector      // 'all' | 'top' | 'bottom' | 'vertical' | { indices: number[] }
  radius: number           // mm
  style: 'round' | 'chamfer'
}
```

For arbitrary user-picked edges, the UI should first call `brepEdges(recipe)` to list the shape's edges (`{index, a, b, mid}`), let the user select, then store `{ kind: 'indices', indices: [3, 7, 12] }` in the node.

### How `evaluate.ts` should route fillet nodes to the worker

1. **Detect**: in `evaluateWorld`, check if a node has `fillets` (and the kernel is manifold, which can't fillet).
2. **Placeholder first**: build and return the unfilleted mesh immediately via the existing manifold pipeline (fast, synchronous).
3. **Async upgrade**: call `brepBuild(recipe)` with the node's recipe + fillets. When the promise resolves, replace the node's mesh asset with the B-rep tessellation. Show the unfilleted mesh as a placeholder until the worker replies.
4. **Cache**: key the worker result by the recipe (node id + fillet params + child transforms) so it's rebuilt only when the subtree changes.

The worker should be instantiated once per session (via `brepStatus()` / `brepBuild` lazy init) and shared across all fillet nodes.

### Spike cleanup

To remove the spike: delete `src/brep/`, `brep-spike.html`, the `spike` entry in `vite.config.ts`, and the two `replicad*` dependencies. The main app is unaffected.
