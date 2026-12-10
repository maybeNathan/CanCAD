# CanCAD User Guide

## Getting Started

CanCAD is a browser-based CAD app for everyday 3D-print modeling — a Tinkercad replacement. Open the app, and you see a 3D viewport with a grid (the **workplane**, z = 0), a toolbar at top, a shape library and inspector on the right, and an outliner on the left.

All measurements are in **millimetres**. Z is up.

## Adding Shapes

Click or drag any shape from the **Shape Library** (right panel) onto the workplane. Each shape spawns with a default size and colour. New shapes are automatically selected.

Supported shapes: box, cylinder, sphere, cone, torus, wedge, pyramid, tube, half sphere, paraboloid, roof, n-sided prism, star, heart, round roof, icosahedron, gear, arrow, screw, nut, spring, text, and imported mesh.

## Selecting

- **Click** an object to select it.
- **Shift-click** to add to or remove from the selection (multi-select).
- **Click and drag** in empty space to draw a **marquee rectangle** — all objects inside the rectangle are selected.
- **Ctrl/⌘ + A** selects all top-level objects.
- **Esc** clears the selection.

## Moving

Once selected, use the **gizmo** to move objects:

1. Press **G** or click the move gizmo button to activate the move gizmo. Handles appear on the viewport.
2. **Drag** a handle to move along that axis. Dragging on the workplane moves in X/Y.
3. The **lift cone** (green axis) moves in Z.
4. Use **arrow keys** to nudge: Left/Right for X, Up/Down for Y. **Ctrl+Up/Down** for Z. Hold **Shift** for 10× faster nudge.

## Resizing

- With the move gizmo active, **drag the corner handles** (white squares) to resize proportionally or along one axis.
- In the **Inspector** panel, change the **Size (mm)** W/D/H values directly.
- **Ctrl/⌘ + drag** a corner handle for proportional scaling from the center.

## Rotating

1. Press **E** or click the rotate gizmo button to activate the rotate gizmo.
2. **Drag** a coloured arc to rotate about that axis. Rotations happen about the object's **bounding box center**.
3. In the **Inspector**, change the **Rotation (deg)** X/Y/Z values directly.

## Solid vs Hole

Every object is either a **Solid** or a **Hole**:

- **Solids** are visible opaque geometry.
- **Holes** appear translucent grey and act as cutouts when objects are grouped together.
- Press **H** to toggle the selected object(s) between Solid and Hole.
- The Inspector shows a **Solid / Hole** segmented control for the same purpose.

A group's geometry is computed as: `union(solid children) − union(hole children)`.

## Group / Ungroup

Select two or more objects and press **Ctrl/⌘ + G** to group them. The group is assigned a name like "Group 1" and its colour matches the first child. The group origin is at the average X/Y and minimum Z of its children.

Press **Ctrl/⌘ + Shift + G** (with a single group selected) to ungroup — children are restored to the parent with world-space transforms baked in.

In the Inspector, a group shows its **Size (mm)** as the world bounding box (W/D/H), plus a "drag handles to resize" hint. Changing the group's colour propagates to all descendant shapes in one undo step. Groups can also be marked Solid or Hole.

## Duplicate and Repeat

1. Select an object and press **Ctrl/⌘ + D** to duplicate it (offset by a small amount).
2. Move the duplicate, then press **Ctrl/⌘ + D** again — CanCAD repeats the same offset, creating evenly-spaced copies. This is Tinkercad's "duplicate and repeat" pattern.

## Align and Mirror

The Inspector's **Align** section provides a 3×3 grid:

- Rows: X, Y, Z axes. Columns: align to min, center, or max.
- Click any button to align all selected objects along that axis to the chosen extreme.

The **Mirror** section has X, Y, Z buttons to mirror selected objects across the corresponding world axis.

## Rounding edges

There are two ways to round edges in CanCAD:

### Quick edge rounding (per-shape EDGES params)

Some shapes (box, cylinder, prism, star, etc.) have built-in **Edge** parameters shown in the Inspector under an **Edges** section:

- **Top edge radius** — rounds the top perimeter of the shape.
- **Bottom edge radius** — rounds the bottom perimeter.
- **Edge style** — choose between "round" (quarter-circle profile) or "chamfer" (45° bevel).

These are fast, synchronous changes that work entirely within the manifold kernel. Set a radius and the shape updates instantly.

### Real edge fillets and chamfers (FILLETS section)

For precise control over *which* edges get rounded, the **FILLETS** section in the Inspector uses the OpenCascade B-rep kernel:

1. Click **+ Fillet edges** in the FILLETS section. A floating panel appears with:
   - **Quick-select buttons**: All, Top, Bottom, Vertical — instantly selects edges by orientation.
   - **Edge picker**: Click edges directly in the 3D viewport to add them to the fillet.
   - **Radius** field — the fillet/chamfer size in mm (default 1 mm).
   - **Round / Chamfer** toggle — choose the edge profile.
2. Click **Apply** to create the fillet feature. The shape recomputes with the rounded edges.
3. You can add multiple fillet features to the same shape, each on different edges.

**Editing existing fillets:**
- Change the radius by typing a new value in the radius field next to each fillet.
- Remove a fillet by clicking the × button.

**What "computing fillets…" means:**
The B-rep fillet computation runs in a background Web Worker (loading the OpenCascade kernel). While computing, the shape displays as a placeholder (unfilleted). Once the worker finishes, the viewport updates to show the actual rounded edges. You can continue working during this time.

**Which shapes support fillets:**
box, cylinder, sphere, cone, torus, halfSphere, n-sided prism, star, heart, arrow, gear, tube, text, wedge, roof, roundRoof.

**Error messages you may see:**
- "imported mesh, not a parametric solid" — imported mesh shapes cannot be filleted.
- "complex threaded geometry not yet supported" — screw and nut shapes.
- "helical sweep not yet supported" — spring shapes.
- "remove the shape's filletTop param or use edge fillets" — if the shape has conflicting built-in edge rounding params, remove them before using the FILLETS section.

## Workplane tool

The **Workplane tool** lets you snap objects to the workplane (z = 0). Activate it by pressing **W** or clicking the Workplane button in the toolbar. When active, selected objects drop so their bottom sits flush on the workplane grid. Press **W** again or click the button to deactivate.

## Organic join

Group parts (**Ctrl+G**), then turn on **Organic join → Smooth** in the Inspector. Instead of a sharp seam, the parts fuse with a smooth, rounded fillet wherever they touch, and small gaps narrower than the radius get bridged. **Radius** (0.5–20 mm, default 3) sets how wide the blend is. Drag the slider and let go, or type a value.

- Only where parts meet changes; every other surface stays exactly as you modelled it.
- It works with imported STLs too. Holes in the group are cut after the join.
- The fillet is computed in the background (about 1 s). Until it's ready you see the sharp seam and a "Computing…" note.
- It can't be combined with edge fillets on the same group, and STEP export writes the group without the join (you get a warning). Use STL or 3MF to keep it.

## Rulers

Rulers sit along the edges of the canvas (workplane) at all times, Tinkercad-style: one along the **front edge** (measuring X) and one along the **left edge** (measuring Y). The origin is the **front-left corner** of the canvas (0, 0). Tick marks every 10 mm and labels every 50 mm (every 20 mm on small canvases) stay muted so they never shout.

Select any part and blue dimension lines run from the edges to its bounding box, showing how far its nearest edges sit from the canvas border. **Click a blue number to type an exact distance** — Enter moves the part so its bounding-box edge lands exactly there; **W / D / H** labels do the same for the part's size (editable only when exactly one shape is selected; groups and multi-selections show them read-only). The rulers never block clicks: selection, dragging and camera orbit work normally. Press **R** or click the **Ruler** toolbar button to hide/show them (the button is highlighted while they are visible).

## Canvas size

The **Canvas** button in the toolbar (next to Snap) sets the workplane size (W × D in mm, 50–1000). Presets cover common printer beds: 200 × 200 (default), 256 × 256 (Bambu X1/P1), 180 × 180 (Bambu A1 mini), 250 × 210 (Prusa MK4), 220 × 220 (Ender 3) and 300 × 300. The grid and the rulers rebuild automatically when you change the size; the camera is left alone.

## View Controls

- **Right-drag** or **Ctrl+left-drag**: orbit camera around the scene center.
- **Middle-click**, **Shift+right-drag** or **Ctrl+Shift+left-drag**: pan.
- **Ctrl+click** (no drag) still adds/removes a part from the selection.
- **Scroll wheel**: zoom.
- **F**: frame the selection (or fit to all if nothing is selected).
- **O**: toggle between perspective and orthographic projection.
- A **view cube** in the corner lets you snap to standard views (front, top, right, isometric).

## Import

Drag files onto the viewport, or use the import button (you can pick several files at once):

- **STL** (binary or ASCII), **OBJ**, **3MF** (including PrusaSlicer / Bambu Studio project files): imported as mesh parts, placed side by side on the workplane.
- **SVG**: the paths are extruded into 3D shapes.

Broken STLs (open seams, duplicate triangles, small holes) are repaired automatically instead of being replaced by a blob: seams are welded and holes patched exactly; only badly broken meshes are rebuilt approximately (a warning toast says which). If a part comes in tiny (under 8 mm), a toast offers **Scale ×25.4** in case the file was in inches. Imported meshes can be resized, grouped, used as holes, shelled and exported like any other shape.

## Shell (hollow)

Select any part (including an imported STL or a group) and turn on **Hollow** in the Inspector's SHELL section:

- **Wall thickness** — mm of material kept inside the outer surface (default 2 mm).
- **Open** — *None* gives a closed hollow part (resin prints, lightweight parts); *Top* or *Bottom* removes that wall so you get a cup, box, tray or lamp shade.

The outer surface stays exactly as it was. Shelling a large STL takes a second or two; moving the part afterwards is instant. The Outliner shows "shell 2 mm" on shelled parts.

## Export

Use the **Export** dropdown in the toolbar to save your design. Tick **Selected only** to export just the selected parts (the file is then named after the part):

- **STL** — exports all visible solids as a single binary STL file. The most widely supported format for 3D printing; use this for most slicers.
- **STL ASCII** — same as STL but in ASCII text format. Larger file size, useful for debugging or simple text-based processing.
- **OBJ** — exports geometry with vertex normals as a single OBJ file. Good for importing into other 3D applications.
- **OBJ + MTL (ZIP)** — exports geometry with per-part MTL material files in a ZIP archive. Each part gets its own OBJ and MTL file.
- **3MF** — exports the full document as a 3MF file. 3MF is a modern format that preserves structure and colours.
- **3MF (COLORS, PER PART)** — exports each top-level object as a separate 3MF file with its colour preserved. Useful when you need individual files with accurate colours.
- **STL PER PART (ZIP)** — exports each top-level object as a separate STL file in a ZIP archive. Useful when printing multiple parts separately.
- **STEP (.step)** — exports the full B-rep geometry as a STEP file. STEP preserves exact solid geometry (not just mesh triangles), making it ideal for CNC machining, CAD interchange, or engineering documentation. When shapes have B-rep fillets, CanCAD waits for those fillets to finish computing before exporting, so the STEP file includes all rounded edges.

**When to use which:**
- **3D printing**: STL (binary) for most slicers; 3MF if your slicer supports it (preserves colours and structure).
- **CAD interchange / CNC**: STEP — preserves exact B-rep geometry including fillets.
- **Other 3D apps**: OBJ for general compatibility; 3MF for colour preservation.
- **Multiple parts**: STL per-part ZIP or OBJ+MTL ZIP.

## Designs Dashboard and Autosave

CanCAD autosaves your current design in the browser (IndexedDB, so designs with large STLs fit). The **Designs** dashboard (accessible from the "My designs" button in the toolbar) shows all your saved designs. Click a design to load it; click the "+" button to start a new one.

## Keyboard Shortcut Reference

| Shortcut | Action |
|----------|--------|
| Delete / Backspace | Delete selected |
| Ctrl/⌘ + Z | Undo |
| Ctrl/⌘ + Shift + Z | Redo |
| Ctrl/⌘ + Y | Redo |
| Ctrl/⌘ + C | Copy |
| Ctrl/⌘ + V | Paste |
| Ctrl/⌘ + D | Duplicate |
| Ctrl/⌘ + G | Group |
| Ctrl/⌘ + Shift + G | Ungroup |
| Ctrl/⌘ + A | Select all |
| H | Toggle Hole / Solid |
| W | Workplane tool |
| G | Gizmo: move |
| E | Gizmo: rotate |
| R | Show / hide rulers |
| F | Frame selection (or home view) |
| D | Drop to workplane |
| Arrow keys | Nudge X/Y (Shift = 10×) |
| Ctrl/⌘ + Arrow ↑/↓ | Nudge Z (Shift = 10×) |
| ? | Keyboard shortcuts help |
| Esc | Clear selection |
| O | Toggle orthographic/perspective |

## Mouse Controls

| Action | Control |
|--------|---------|
| Select / drag / marquee select | Left click |
| Orbit camera | Right-drag or Ctrl+drag |
| Pan | Middle-click, Shift+Right-drag or Ctrl+Shift+drag |
| Zoom | Scroll wheel |
