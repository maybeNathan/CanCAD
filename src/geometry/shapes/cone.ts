import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { num, int, clamp } from './_helpers'

// Cone. topRadiusRatio 0 → pointy apex, 1 → cylinder.
export const def: ShapeDef = {
  kind: 'cone',
  label: 'Cone',
  category: 'basic',
  defaultSize: [20, 20, 20],
  defaultColor: '#8e5ae8',
  params: [
    { key: 'topRadiusRatio', label: 'Top Radius', type: 'number', default: 0, min: 0, max: 1, step: 0.05 },
    { key: 'sides', label: 'Sides', type: 'int', default: 32, min: 3, max: 128 },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const ratio = clamp(num(params, 'topRadiusRatio', 0), 0, 1)
    const sides = int(params, 'sides', 32, 3)
    const [w, d, h] = size
    const rLow = Math.max(w, d) / 2
    const rHigh = rLow * ratio
    const m = Manifold.cylinder(h, rLow, rHigh, sides)
    return applyMirror(fitToSize(m, size), params)
  },
}
