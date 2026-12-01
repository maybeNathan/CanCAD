import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { contour, regularPolygon, int } from './_helpers'

// Polygon: regular n-gon prism.
export const def: ShapeDef = {
  kind: 'polygon',
  label: 'Polygon',
  category: 'extra',
  defaultSize: [20, 20, 20],
  defaultColor: '#5a9ec8',
  params: [
    { key: 'sides', label: 'Sides', type: 'int', default: 6, min: 3, max: 64 },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const sides = int(params, 'sides', 6, 3)
    const [w, d, h] = size
    const r = Math.max(w, d) / 2
    const poly = regularPolygon(sides, r, Math.PI / 2)
    const cs = contour(wasm, poly)
    const m = cs.extrude(h)
    cs.delete()
    return applyMirror(fitToSize(m, size), params)
  },
}
