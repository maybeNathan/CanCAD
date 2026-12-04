import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { int, contour, num } from './_helpers'

// Paraboloid: revolve a y = x² profile (in manifold space: contour in XY,
// revolved about Y then set as Z). Profile runs from (0,0) up to (1,1).
export const def: ShapeDef = {
  kind: 'paraboloid',
  label: 'Paraboloid',
  category: 'extra',
  defaultSize: [20, 20, 20],
  defaultColor: '#5ad8c8',
  params: [
    { key: 'segments', label: 'Segments', type: 'int', default: 32, min: 4, max: 256 },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const segments = int(params, 'segments', 32, 4)
    // Sample y = x² from x=0..1, then close the contour along the axis and base.
    const n = 32
    // Profile (radius, height) of z = 1 − r²: wide flat base at z=0, rounded point at z=1.
    // In revolve space X is the radius and Y the axis (becomes Z).
    const pts: [number, number][] = [[0, 0]]
    for (let i = 0; i < n; i++) {
      const r = 1 - i / n
      pts.push([r, 1 - r * r])
    }
    pts.push([0, 1])
    const cs = contour(wasm, pts)
    const m = Manifold.revolve(cs, segments)
    return applyMirror(fitToSize(m, size), params)
  },
}
