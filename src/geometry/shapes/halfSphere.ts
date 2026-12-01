import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { int } from './_helpers'

// HalfSphere: hemisphere, flat side down (cut below z=0).
export const def: ShapeDef = {
  kind: 'halfSphere',
  label: 'Half Sphere',
  category: 'extra',
  defaultSize: [20, 20, 10],
  defaultColor: '#e85a8e',
  params: [
    { key: 'segments', label: 'Segments', type: 'int', default: 32, min: 4, max: 256 },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const segments = int(params, 'segments', 32, 4)
    const [w, d, h] = size
    const r = Math.max(w, d) / 2
    // Full sphere centered so its bottom is at z=0, then trim below z=0.
    const sphere = Manifold.sphere(r, segments).translate([0, 0, r])
    const cutter = Manifold.cube([w + 2 * r, d + 2 * r, r + 1], true)
      .translate([0, 0, -(r + 1) / 2])
    const m = sphere.subtract(cutter)
    sphere.delete()
    cutter.delete()
    return applyMirror(fitToSize(m, size), params)
  },
}
