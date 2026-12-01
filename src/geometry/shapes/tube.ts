import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { num, int, clamp } from './_helpers'

// Tube: hollow cylinder (outer minus inner cylinder).
export const def: ShapeDef = {
  kind: 'tube',
  label: 'Tube',
  category: 'extra',
  defaultSize: [20, 20, 20],
  defaultColor: '#8e8e9e',
  params: [
    { key: 'wallThickness', label: 'Wall Thickness', type: 'number', default: 2, min: 0.1, step: 0.5 },
    { key: 'sides', label: 'Sides', type: 'int', default: 32, min: 3, max: 128 },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const wall = num(params, 'wallThickness', 2)
    const sides = int(params, 'sides', 32, 3)
    const [w, d, h] = size
    const rOuter = Math.max(w, d) / 2
    const rInner = Math.max(0.001, rOuter - wall)
    const outer = Manifold.cylinder(h, rOuter, rOuter, sides)
    const inner = Manifold.cylinder(h + 2, rInner, rInner, sides).translate([0, 0, -1])
    const m = outer.subtract(inner)
    inner.delete()
    return applyMirror(fitToSize(m, size), params)
  },
}
