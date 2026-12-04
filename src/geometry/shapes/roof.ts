import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { contour, type Point2 } from './_helpers'

// Roof: triangular prism (gable). Symmetric peak in XZ, extruded along Y.
// Triangle: (-w/2,0) → (w/2,0) → (0,h).
export const def: ShapeDef = {
  kind: 'roof',
  label: 'Roof',
  category: 'extra',
  defaultSize: [20, 20, 10],
  defaultColor: '#c85a3a',
  params: [],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const [w, d, h] = size
    const tri: Point2[] = [
      [-w / 2, 0],
      [w / 2, 0],
      [0, h],
    ]
    const cs = contour(wasm, tri)
    let m = cs.extrude(d)
    cs.delete()
    // Rotate +90° about X: profile Y (up) → Z, extrusion → Y. Ridge along Y, peak at the X centre.
    m = m.rotate([90, 0, 0])
    return applyMirror(fitToSize(m, size), params)
  },
}
