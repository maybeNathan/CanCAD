# BoolForge Improvement Plan

## Current baseline
- Builds and serves at http://100.112.96.29:5173/
- Primitives add to scene (button click fix just deployed)
- No camera controls, no selection, no transforms, no booleans, no derivatives, no outliner, no delete, no import/export

## Phase 1 — Core interactions (this session)
1. Verify button clicks work (console trace)
2. Add OrbitControls (orbit/zoom/pan)
3. Add object selection via raycasting (click mesh in 3D view → highlight/select)
4. Add TransformControls (translate/rotate/scale gizmo) for selected object
5. Add object outliner panel (list nodes, click to select, delete button)
6. Remove debug console.log statements
7. Rebuild + serve + test

## Phase 2 — Boolean operations
1. Wire computeBoolean to actual WASM csg() (replace simpleCSG concatenation fallback)
2. Add Union / Difference / Intersection buttons to toolbar
3. Boolean result becomes a new DAG node (combine two selected meshes)
4. Rebuild + serve + test

## Phase 3 — Derivatives & editing
1. Wire fillet, chamfer, shear, extrude, hole to UI
2. Connect face/edge selection for derivative targets
3. Add parameter editing panel (size, position, rotation, amount)
4. Rebuild + serve + test

## Phase 4 — Polish & export
1. STL export
2. Import (STL/OBJ)
3. Colors/materials per object
4. Grid snap for transforms
5. Code cleanup, remove TODOs
6. Final end-to-end test
