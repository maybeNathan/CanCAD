import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { num, int, clamp } from './_helpers'

export const def: ShapeDef = {
  kind: 'cylinder',
  label: 'Cylinder',
  category: 'basic',
  defaultSize: [20, 20, 20],
  defaultColor: '#f2a33a',
  params: [
    { key: 'sides', label: 'Sides', type: 'int', default: 32, min: 3, max: 128 },
    { key: 'bevel', label: 'Bevel', type: 'number', default: 0, min: 0, step: 0.5 },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const sides = int(params, 'sides', 32, 3)
    const bevel = num(params, 'bevel', 0)
    const [w, d, h] = size
    const r = Math.max(w, d) / 2
    // Build circular, then fit to the exact (possibly non-circular) footprint.
    let m: any = Manifold.cylinder(h, r, r, sides)
    // Bevel: chamfer the top and bottom rims with truncated-cone cutters.
    if (bevel > 0) {
      const b = Math.min(bevel, h / 2, r)
      // Top rim: cut above a cone that tapers from r+b (at z=h-b) to r (at z=h).
      const rimTop = Manifold.cylinder(b, r + b, r, sides).translate([0, 0, h - b])
      // Bottom rim: cut below a cone that tapers from r+b (at z=0) to r (at z=b).
      const rimBottom = Manifold.cylinder(b, r + b, r, sides).translate([0, 0, 0])
      m = m.subtract(rimTop).subtract(rimBottom)
      rimTop.delete()
      rimBottom.delete()
    }
    return applyMirror(fitToSize(m, size), params)
  },
}
