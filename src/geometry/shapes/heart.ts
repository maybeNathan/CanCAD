import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { contour, heartPoints, center2 } from './_helpers'

// Heart: heart-shaped prism (~64-point parametric outline).
export const def: ShapeDef = {
  kind: 'heart',
  label: 'Heart',
  category: 'extra',
  defaultSize: [20, 20, 20],
  defaultColor: '#e83a5a',
  params: [],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const pts = center2(heartPoints(64))
    const cs = contour(wasm, pts)
    const m = cs.extrude(size[2])
    cs.delete()
    return applyMirror(fitToSize(m, size), params)
  },
}
