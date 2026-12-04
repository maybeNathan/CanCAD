import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { contour, type Point2 } from './_helpers'

// Wedge: right-triangle prism, slope down along +X, extruded along Y.
// Triangle in XZ: (0,0) → (w,0) → (0,h) — right angle at origin, hypotenuse from
// (w,0) up to (0,h). Extruded to depth d in Y.
export const def: ShapeDef = {
  kind: 'wedge',
  label: 'Wedge',
  category: 'extra',
  defaultSize: [20, 20, 20],
  defaultColor: '#5ecf6e',
  params: [],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const [w, d, h] = size
    // Build triangle in XY (will become XZ after rotate -90 about Y).
    const tri: Point2[] = [
      [0, 0],
      [w, 0],
      [0, h],
    ]
    const cs = contour(wasm, tri)
    let m = cs.extrude(d) // now w×d×h, but slope is along X with flat bottom
    // Rotate +90° about X: profile Y (up) → Z, extrusion → Y. Tall side at −X, slope down toward +X.
    m = m.rotate([90, 0, 0])
    return applyMirror(fitToSize(m, size), params)
  },
}
