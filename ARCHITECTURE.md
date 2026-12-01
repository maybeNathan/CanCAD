# BoolForge v2 — Architecture (Tinkercad-replacement target)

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
    types.ts        Doc / Node / ShapeKind types (the contract — change only with orchestrator approval)
    store.ts        zustand store: doc, selection, clipboard, history (undo/redo), all mutating actions
    ops.ts          pure doc → doc functions (group, ungroup, align, mirror, duplicate…) used by store
    ids.ts          id generation
  geometry/
    kernel.ts       initKernel() (async wasm load), getManifold(), toBufferGeometry(manifold), transforms
    shapes/         one file per ShapeKind: export const def: ShapeDef  (see types.ts)
    shapes/index.ts registry: SHAPES: Record<ShapeKind, ShapeDef>
    evaluate.ts     evaluateNode(doc, id) → Manifold in world space; groups = union(solids) − union(holes); cached
  viewport/
    Viewport.tsx    React wrapper; owns the THREE renderer
    scene.ts        Z-up scene, lights, workplane grid (mm), camera + OrbitControls, view presets
    selection.ts    raycast pick, shift-multi-select, marquee select
    gizmo.ts        TransformControls + snap; drag-on-workplane move
  ui/
    App.tsx         layout: Toolbar (top), Viewport (center), ShapeLibrary + Inspector (right), Outliner (left)
    Toolbar.tsx  ShapeLibrary.tsx  Inspector.tsx  Outliner.tsx  …
  io/
    stl.ts obj.ts threemf.ts project.ts autosave.ts
tests/              vitest unit tests (pure modules: ops, shapes, evaluate, io)
e2e/                playwright scripts (scripts/shot.mjs harness)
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
