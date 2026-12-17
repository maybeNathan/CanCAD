# CanCAD validation checklist (main after the 2026-12-17 Hermes merge)

Tick each box as you go. Each item is: **what to do → what you should see** · `file → function` that does it.
**NEW** = arrived in this merge (Hermes branches + the fixes made during review). Everything else was already on main
and is listed so one pass covers the whole app.

Run it: `cd ~/boolforge && npm run dev -- --host` and open the printed URL (the `--host` one works from your phone on
Tailscale). Unit tests: `npx vitest run` (730 pass). Build: `npm run build`.

Tip for checking numbers: select something and read the Inspector (Size / Position), or open the browser console and use
`__bf.getState().doc` / `__bf.worldBBox(id)`.

---

## 1. Workspace, camera, view

- [ ] Orbit (right-drag or Ctrl-drag), pan, zoom → smooth, Z stays up · `viewport/scene.ts → createViewportScene`
- [ ] View cube: click TOP / FRONT / LEFT faces → camera snaps to that view · `viewport/ViewCube.ts → createViewCube`
- [ ] Home / Fit all buttons; **F** fits selection (or everything) · `viewport/keyboard.ts → onKeyDown 'f'`, `scene.fitToBox`
- [ ] **O** or the Perspective button toggles ortho/perspective · `scene.toggleProjection`
- [ ] Canvas popover: set workplane 300×200 → grid and rulers rebuild, camera stays put · `store.setSettings`, `viewport/ruler.ts → clampCanvasDim`
- [ ] Rulers on the canvas edges; **R** hides/shows them, survives reload · `viewport/ruler.ts → createRuler`
- [ ] Snap checkbox + step (0.1–10 mm): moving/resizing lands on the step · `viewport/handles.ts → snapValue`

## 2. Shapes (library on the right)

- [ ] Click or drag each basic shape (Box, Cylinder, Sphere, Cone, Torus) → appears sitting ON the workplane, size matches its defaults · `viewport/drop.ts → placeNewShape`, `geometry/shapes/<kind>.ts → def.build`, `geometry/kernel.ts → fitToSize`
- [ ] Extra shapes: Wedge, Pyramid, Tube, Half Sphere, Paraboloid, Roof, Polygon, Star, Heart, Round Roof, Icosahedron, Gear, Arrow, Screw, Nut, Spring, Text → each renders, no console errors · same as above
- [ ] **NEW** Palette shows icons for **Thread** and **Threaded Hole** (were blank) · `ui/panels/icons.tsx → MODELS.thread / threadedHole`
- [ ] Change a shape's Parameters (e.g. Polygon sides, Gear teeth, Text string/font) → geometry updates · `ui/panels/Inspector.tsx → ParamField`, `geometry/evaluate.ts → buildLocalSolid`

## 3. Select, move, resize, rotate

- [ ] Click selects; Shift-click adds; drag on empty space = marquee; **Esc** clears; **Ctrl+A** all · `viewport/selection.ts → createSelection`, `store.select / toggleSelect / clearSelection`
- [ ] Drag a shape across the workplane → moves on the grid step · `viewport/selection.ts` (drag), `store.updateNodes`
- [ ] Arrow keys nudge X/Y (Shift ×10); Ctrl+↑/↓ nudge Z · `keyboard.ts → arrow handling`
- [ ] Corner/edge handles resize; top handle sets height; group resize scales children · `viewport/handles.ts → cornerResizePosition, edgeResizeSize, groupResizeFactor`
- [ ] Rotation arcs rotate (snap to 15° with snap on) · `viewport/handles.ts`, `viewport/gizmo.ts`
- [ ] **D** drops the selection onto the workplane · `ops.ts → dropToWorkplane`
- [ ] Ruler labels: click the W/D/H or distance label, type a number, Enter → applies as one undo step · `ruler.ts → moveDeltaForDistance`, `store.updateNode`
- [ ] **NEW — geometry snap:** with Snap on, drag box A so the cursor nears a corner, edge midpoint or face center of box B (including the TOP corners) → A's grabbed point lands exactly on it; away from B, grid snap as usual · `viewport/snap.ts → localSnapPoints, docSnapCandidates, findSnapTarget`, `viewport/selection.ts` (drag move). *Fixed in review: points were half a height too low; edge midpoints were duplicate corners.* Limit: top-level shapes only (not group children); round shapes snap to their axis points only.

## 4. Edit operations

- [ ] Undo/redo (Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y); a whole drag is one undo step · `store.undo / redo`, `beginInteraction / endInteraction`
- [ ] Copy/Paste (Ctrl+C/V), Duplicate (Ctrl+D), repeat-duplicate keeps the same offset · `ops.ts → pasteSubtree, duplicateNodes, repeatDuplicate`
- [ ] **NEW** Duplicating a GROUP keeps its children in place relative to the group (no double shift) · `ops.ts → duplicateNodes`
- [ ] Delete (Del/Backspace) · `ops.ts → deleteNodes`
- [ ] Mirror X/Y/Z (toolbar) · `ops.ts → mirrorNodes`
- [ ] Multi-select → Align (min/center/max per axis) and Distribute (centers / gaps) · `ops.ts → alignNodes, distributeNodes`
- [ ] Lock / hide from the Outliner; locked parts don't move · Outliner, `store.updateNode`
- [ ] **NEW — Pattern** (Inspector → Pattern, any selection): linear n=4, X, 10 mm → 3 copies 10 mm apart; circular n=6, 360°, center 0,0 → ring of 6 facing outward; Ctrl+Z removes the whole pattern in one step · `ops.ts → patternNodes`, `store.pattern`, `Inspector.tsx → PatternSection`. *Fixed in review: the Pattern panel covered the Parameters fields; it now scrolls with the Inspector.* Limits: copies are plain nodes (not a live pattern); circular is around Z only; center defaults to world 0,0.

## 5. Solid / Hole / Group (CSG)

- [ ] **H** or the toolbar toggles Hole → translucent striped ghost · `ops.ts → setHole`
- [ ] Group (Ctrl+G) a box + a cylinder hole → hole is cut; Ungroup (Ctrl+Shift+G) restores both in place · `ops.ts → groupNodes, ungroupNode`, `evaluate.ts → evaluateWorld`
- [ ] Group with only holes → empty geometry but still selectable · `evaluate.ts`
- [ ] Nested groups 3 deep stay correct after moving the outer group · `evaluate.ts → nodeWorldMatrix`

## 6. Fillets, chamfers, shell, organic join

- [ ] Inspector → Fillets → "+ Fillet edges": pick edges on a box, radius 2, Round → "Computing fillets…" then rounded edges; Chamfer style gives flat bevels · `viewport/edgePick.ts → createEdgePick`, `brep/recipe.ts → buildRecipe`, `geometry/brepRouting.ts → requestBrepMesh`, `brep/core.ts → buildMesh`
- [ ] Fillet an unsupported shape (Screw, imported STL) → clear reason shown, no hang · `brep/recipe.ts → brepSupport`
- [ ] Huge radius → clamped, or a "try a smaller radius" message within 20 s, app stays responsive · `brepRouting.ts` timeout
- [ ] Shell: tick Hollow, wall 1.6, open top → cup; open bottom → tray; works on an imported STL · `geometry/shell.ts → shellManifold`, `geometry/shellRouting.ts → shellLocal`
- [ ] Organic join on a group of two touching parts, radius 3 → smooth fillet only at the joint · `geometry/blend.ts → blendFillet`, `shellRouting.ts → blendLocal`

## 7. **NEW — Sketch mode** (toolbar pencil or **S**)

- [ ] **S** → chip bar appears (Polyline L / Rect R / Circle C / Finish / Cancel); cursor is a crosshair · `viewport/sketchTool.ts → createSketchTool, setActive`
- [ ] Rect: two clicks; Circle: center then radius; Polyline: clicks, double-click closes. Points follow grid snap · `sketchTool.ts` pointer handlers, `viewport/sketchMath.ts`
- [ ] Draw a rect with a circle inside it, Enter → one solid with a round hole through it, sitting exactly where you drew it · `sketchTool.ts → finish, finishPlacement`, `geometry/sketch.ts → primsToRings, classifyRings, sketchPrimsToManifoldSized`
- [ ] Inspector shows the sketch at the CENTER of what you drew; W/D scale the footprint, H is the extrusion height (no separate Extrude field) · `evaluate.ts → buildLocalSolid (sketch branch)`, `sketch.ts → sketchFitScale, sketchExtrudeHeight`. *Fixed in review: W/D/H used to do nothing.*
- [ ] Rotate the sketch 90° and move it, then double-click it → the edit overlay lies exactly on the shape; add a stroke, Enter → shape updates in place, no jump · `sketchTool.ts → edit, frameForNode, frameNow`. *Fixed in review: the overlay used to appear on the active workplane, not on the shape.*
- [ ] Workplane tool (**W**) on a box's side face, then sketch → profile is drawn on that face and extrudes outward · `viewport/workplane.ts`, `workplaneMath.ts → eulerForNormal`
- [ ] Esc cancels the current stroke (second Esc leaves the tool); Ctrl+Z after Finish removes the sketch · `sketchTool.ts` keys, `store.undo`
- [ ] Sketch survives reload (autosave) and exports a watertight STL · `io/autosave.ts`, `io/exportDoc.ts`
- Limits: no constraints/dimensions, no arcs, no revolve/sweep/loft yet; stretching W≠D turns circles into 64-gons on re-edit.

## 8. **NEW — Measure**

- [ ] Select exactly two shapes → amber line + "⇹ N mm" label = true closest surface-to-surface distance (blue W/D/H dims still show the bbox) · `viewport/ruler.ts → refreshDim`, `geometry/meshDistance.ts → minSurfaceDistance, soupFromManifoldMesh`
- [ ] Two boxes 10 mm apart → 10.00; touching/overlapping → 0 · same
- [ ] Two crossed bars (one rotated 45°, closest points on edge interiors) → exact gap · same *(edge-to-edge accuracy fix — see the merge notes for status)*
- [ ] A small box next to a big imported STL → correct distance, no freeze · same *(perf-guard fix — see the merge notes)*
- Limit: shapes only (not groups); curved surfaces are approximated to the mesh.

## 9. **NEW — Section view** (Section button under the view cube)

- [ ] Click Section → model cut in half at the MIDDLE of the scene along Z (not erased), cut interior shaded · `viewport/section.ts → createSection, sectionCenter, planeFromAxis`, `Viewport.tsx` recenter, `sync.ts → setDoubleSided`. *Fixed in review: the default used to clip away everything.*
- [ ] X / Y / Z buttons → plane moves to the scene center on that axis; Offset field moves it; Flip keeps the other half · same
- [ ] Section off → normal single-sided look again · `sync.ts → setDoubleSided(false)`
- Limits: no cap face on the cut; picking can still hit clipped parts; the grid is clipped too.

## 10. **NEW — Print checks** (Inspector, single selection)

- [ ] Print check → "Check overhangs" (30/45/60°) on a mushroom shape → underside faces red + % stats; a plain box → "printable as-is" · `geometry/printability.ts → analyzeOverhangs`, `viewport/printCheck.ts → runPrintCheck`
- [ ] Raise the box to Z=20 and check → its bottom is NOT flagged (plate = the part's lowest point) · `printability.ts → analyzeOverhangs (plateZ)`. *Fixed in review.*
- [ ] Move/resize the part or select another → the red overlay clears · `Inspector.tsx → PrintCheckSection` effect. *Fixed in review.*
- [ ] Wall check (0.8/1.2/… mm) on a shelled part with a 0.6 mm wall → amber faces + min wall; on a big STL it says "checked N of M faces" · `geometry/wallThickness.ts → analyzeWallThickness`, `viewport/wallCheck.ts → runWallCheck`, `ui/panels/WallCheckSection.tsx`
- Limit: wall check samples up to 6000 faces on big meshes, so a thin spot can be missed there.

## 11. **NEW — Threads**

- [ ] Add **Thread** → ISO metric rod; Size param picks M2…M10; length = H; W/D don't squash it · `geometry/shapes/thread.ts → build`, `geometry/threadProfile.ts → buildThreadMesh, profileRadius, pitchForDiameter` *(size param — see merge notes)*
- [ ] Left-hand checkbox reverses the helix · `threadProfile.ts → radiusAt`
- [ ] Add **Threaded Hole** → block with an internal thread; Size param + Clearance (default 0.2 mm) · `geometry/shapes/threadedHole.ts → build` *(size + clearance — see merge notes)*
- [ ] Real test: print an M5 Threaded Hole (clearance 0.2) and an M5 bolt → bolt threads in by hand
- Limits: no fillets on threads (B-rep unsupported, reason shown); M2–M10 coarse only.

## 12. Import

- [ ] Import (toolbar) or drag-drop STL / OBJ / 3MF / SVG, several at once → placed side by side · `ui/panels/Toolbar.tsx → importFiles`, `io/stl.ts → parseSTL`, `io/obj.ts → parseOBJ`, `io/threemf.ts → parse3MF`, `io/svg.ts → importSVGAsShape`, `io/project.ts → importMeshAsShape, findSideBySidePosition`
- [ ] A broken STL (holes, flipped faces) → repaired + warning toast · `geometry/meshRepair.ts → repairToManifold, lastRepairReport`
- [ ] A part under 8 mm → "Scale ×25.4 (was inches)" toast works · `Toolbar.tsx` inch-fix toast
- [ ] PrusaSlicer/Bambu 3MF with several objects → all parts at the right places · `threemf.ts → parse3MF`
- [ ] **NEW — STEP import:** drop a `.step`/`.stp` (e.g. one exported from CanCAD or Fusion) → tessellated part at the right size; a garbage file → error toast within 20 s, app fine · `brep/core.ts → importStep`, `brep/worker.ts → replyStepImport`, `brep/client.ts → brepStepImport`. Limit: arrives as a mesh (no fillets on it afterwards); multi-body STEP becomes one part.

## 13. Export

- [ ] Export → STL (binary + ASCII), OBJ, OBJ+MTL zip, 3MF, colored 3MF, STEP, per-part ZIP → files open in your slicer / CAD · `io/exportDoc.ts → exportDoc, exportPartsZip, settleAsyncGeometry`, `io/stl.ts → exportSTLBinary/Ascii`, `io/obj.ts → exportOBJ/WithMTL`, `io/threemf.ts → export3MF/Colored`, `brep/core.ts → exportStep`
- [ ] Export while fillets/shell are still computing → waits, exports the finished geometry · `settleAsyncGeometry`
- [ ] STEP with a shelled part → warning that STEP ignores shells · `toastHelpers.ts → STEP_SHELL_WARNING`

## 14. Designs, autosave, versions

- [ ] Edit, reload the page → design comes back (IndexedDB autosave) · `io/autosave.ts → saveDesign, loadDesign, lastOpened`
- [ ] My designs (grid icon, top left) → **NEW** your saved designs actually appear (fixed: the list used to come up empty) · `autosave.ts → listDesigns, designExists`
- [ ] Rename (double-click the name), Duplicate, Delete, open another, New design · `autosave.ts → renameDesign, duplicateDesign`, `ui/Dashboard.tsx`
- [ ] **NEW — Save version:** Open menu (folder icon) → "Save version…", name it → toast "Saved version …" · `ui/panels/Toolbar.tsx → handleSaveVersion`, `io/versionHistory.ts → snapshotVersion`
- [ ] **NEW** My designs → Versions on a card → list newest first; Restore brings it back (current state snapshotted first, so restore is undoable); delete a version · `ui/Versions.tsx`, `versionHistory.ts → listVersions, loadVersion, deleteVersion`
- [ ] **NEW** Delete a design that has versions → its versions are gone too · `versionHistory.ts → deleteDesignWithVersions, deleteAllVersions`
- [ ] Save design (download .cancad.json) and Open file… it back · `io/project.ts → serializeDoc, parseDoc`
- [ ] Open menu → each example (gear pair, ring, phone stand, keychain, organizer, half pipe) loads and renders · `Toolbar.tsx → handleOpenExample`

## 15. Not merged (your call)

- `hermes/shell-speed`: makes hollowing ~4× faster on big STLs by lowering the voxel budget 3M → 2.5M, which makes hollowed
  cavities ~2.5% smaller / walls slightly coarser. Merge it only if that trade is fine for you.
