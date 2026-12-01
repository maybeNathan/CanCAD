# BoolForge User Guide

## Getting Started

BoolForge is a browser-based CAD app for everyday 3D-print modeling — a Tinkercad replacement. Open the app, and you see a 3D viewport with a grid (the **workplane**, z = 0), a toolbar at top, a shape library and inspector on the right, and an outliner on the left.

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

1. Press **W** or **G** to activate the move gizmo. Handles appear on the viewport.
2. **Drag** a handle to move along that axis. Dragging on the workplane moves in X/Y.
3. The **lift cone** (green axis) moves in Z.
4. Use **arrow keys** to nudge: Left/Right for X, Up/Down for Y. **Ctrl+Up/Down** for Z. Hold **Shift** for 10× faster nudge.

## Resizing

- With the move gizmo active, **drag the corner handles** (white squares) to resize proportionally or along one axis.
- In the **Inspector** panel, change the **Size (mm)** W/D/H values directly.
- **Ctrl/⌘ + drag** a corner handle for proportional scaling from the center.

## Rotating

1. Press **E** or **R** to activate the rotate gizmo.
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
2. Move the duplicate, then press **Ctrl/⌘ + D** again — BoolForge repeats the same offset, creating evenly-spaced copies. This is Tinkercad's "duplicate and repeat" pattern.

## Align and Mirror

The Inspector's **Align** section provides a 3×3 grid:

- Rows: X, Y, Z axes. Columns: align to min, center, or max.
- Click any button to align all selected objects along that axis to the chosen extreme.

The **Mirror** section has X, Y, Z buttons to mirror selected objects across the corresponding world axis.

## Workplane and Ruler

The workplane is the XY grid at z = 0. Use **D** to drop selected objects onto the workplane (sets minimum Z to 0). The grid step (snap distance) is controlled by the grid step selector in the toolbar.

## View Controls

- **Right-drag**: orbit camera around the scene center.
- **Middle-click or Shift+right-drag**: pan.
- **Scroll wheel**: zoom.
- **F**: frame the selection (or fit to all if nothing is selected).
- **O**: toggle between perspective and orthographic projection.
- A **view cube** in the corner lets you snap to standard views (front, top, right, isometric).

## Import

Use the import button in the toolbar:

- **STL** (binary or ASCII): imported as mesh shapes.
- **OBJ**: imported as mesh shapes with optional material.
- **SVG**: imported as cross-sections — the SVG paths are extruded into 3D shapes.

Imported meshes appear in the shape library under "Imported" and are stored as assets in the document.

## Export

Export buttons in the toolbar:

- **STL**: exports all visible solids as a single STL file (ready for 3D printing).
- **OBJ**: exports geometry with normals.
- **3MF**: exports the full document including colours.
- **Per-part ZIP**: downloads each top-level object as a separate file.

## Designs Dashboard and Autosave

BoolForge autosaves your current design to the browser's local storage. The **Designs** dashboard (accessible from the toolbar) shows all your saved designs. Click a design to load it; click the "+" button to start a new one.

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
| W / G | Gizmo: move |
| E / R | Gizmo: rotate |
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
| Select / drag / marquee | Left click |
| Orbit camera | Right-drag |
| Pan | Middle-click or Shift+Right-drag |
| Zoom | Scroll wheel |
