# BoolForge

A browser-based CAD app for everyday 3D-print modeling — a Tinkercad replacement with **real edge fillets** powered by OpenCascade.

## Features

- **Parametric shapes** — box, cylinder, sphere, cone, torus, wedge, pyramid, tube, half sphere, paraboloid, roof, n-sided prism, star, heart, round roof, icosahedron, gear, arrow, screw, nut, spring, text, and imported mesh.
- **CSG operations** — group and ungroup solids and holes (Tinkercad-style boolean union/difference).
- **Real edge fillets & chamfers** — pick any edge on any supported shape and apply a fillet or chamfer via the OpenCascade B-rep kernel. Quick-select by orientation (All, Top, Bottom, Vertical).
- **Transform tools** — move, rotate, resize with gizmos or direct numeric input.
- **Align & mirror** — snap selected objects to min/center/max on any axis; mirror across X, Y, or Z.
- **Duplicate & repeat** — Tinkercad-style duplicate-and-repeat for even spacing.
- **Import** — STL (binary/ASCII), OBJ, and SVG (extruded into 3D).
- **Export** — STL, STL ASCII, OBJ, OBJ+MTL ZIP, 3MF, 3MF per-part with colours, STL per-part ZIP, and STEP (exact B-rep geometry).
- **Undo/redo** — snapshot-based, up to 200 steps.
- **Autosave** — designs saved to browser local storage.

## Quick Start

```bash
# Install dependencies
npm ci

# Start the dev server (http://localhost:5173)
npm run dev

# Build for production
npm run build

# Verify deployment
bash scripts/verify-deploy.sh
```

## Testing

```bash
# Unit tests (vitest)
npx vitest run

# End-to-end acceptance tests
bash scripts/e2e.sh
```

## Project Layout

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full directory layout, data model, and architecture details.

Key directories:
- `src/` — application source code
  - `model/` — document types, zustand store, pure operations
  - `geometry/` — manifold kernel, shape generators, B-rep routing
  - `brep/` — OpenCascade worker, protocol, recipe builder, API
  - `viewport/` — Three.js scene, selection, gizmo, keyboard shortcuts
  - `ui/` — React components (toolbar, inspector, shape library, outliner)
  - `io/` — file I/O (STL, OBJ, 3MF, SVG, project format, ZIP)
- `tests/` — vitest unit tests
- `e2e/` — Playwright acceptance test scenarios
- `scripts/` — build and test helpers
- `src/examples/` — sample designs (JSON)

## License

Private — all rights reserved.
