import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { contour, regularPolygon, int } from './_helpers'

// Pyramid: regular n-gon base, apex at top center.
export const def: ShapeDef = {
  kind: 'pyramid',
  label: 'Pyramid',
  category: 'extra',
  defaultSize: [20, 20, 20],
  defaultColor: '#e8b93a',
  params: [
    { key: 'sides', label: 'Sides', type: 'int', default: 4, min: 3, max: 64 },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const sides = int(params, 'sides', 4, 3)
    const [w, d, h] = size
    const r = Math.max(w, d) / 2
    const poly = regularPolygon(sides, r, Math.PI / 2) // flat side down for square
    const cs = contour(wasm, poly)
    // Extrude with scaleTop {0,0} gives a pure cone/pyramid with apex at top.
    const m = Manifold.extrude(cs, h, 0, 0, [0, 0])
    return applyMirror(fitToSize(m, size), params)
  },
}
