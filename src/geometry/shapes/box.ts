import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { num, int } from './_helpers'

// Box. With radius > 0 it is a rounded box built as the convex hull of spheres
// placed at the corners, edges, and face centers (a minkowski-like rounding).
export const def: ShapeDef = {
  kind: 'box',
  label: 'Box',
  category: 'basic',
  defaultSize: [20, 20, 20],
  defaultColor: '#e8562a',
  params: [
    { key: 'radius', label: 'Corner Radius', type: 'number', default: 0, min: 0, step: 0.5 },
    { key: 'steps', label: 'Sphere Segments', type: 'int', default: 8, min: 3, max: 64 },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const r = num(params, 'radius', 0)
    const steps = int(params, 'steps', 8, 3)
    let m: any
    if (r > 0) {
      // Place spheres at every corner, edge-midpoint, and face-center of a
      // slightly inset box; the convex hull of all of them is a rounded box.
      const hx = size[0] / 2
      const hy = size[1] / 2
      const hz = size[2] / 2
      const centers: [number, number, number][] = []
      for (const sx of [-1, 0, 1]) {
        for (const sy of [-1, 0, 1]) {
          for (const sz of [-1, 0, 1]) {
            // Only keep points that lie on the box surface (not the interior).
            const onSurface = (sx === 0 ? false : true) || (sy === 0 ? false : true) || (sz === 0 ? false : true)
            if (!onSurface && !(sx === 0 && sy === 0 && sz === 0)) continue
            centers.push([hx * sx, hy * sy, hz * sz])
          }
        }
      }
      const spheres = centers.map((c) => Manifold.sphere(r, steps).translate([c[0], c[1], c[2]]))
      m = Manifold.hull(spheres)
    } else {
      m = Manifold.cube(size, true).translate([0, 0, size[2] / 2])
    }
    return applyMirror(fitToSize(m, size), params)
  },
}
