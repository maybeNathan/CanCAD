import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { num, int } from './_helpers'
import { roundedPrism, FILLET_PARAMS, readFilletParams } from '../fillet'

// Box. With radius > 0 it is a rounded box built as the convex hull of spheres
// placed at the corners, edges, and face centers (a minkowski-like rounding).
//
// The 'radius' param rounds ALL edges/corners (takes precedence when > 0).
// filletTop/filletBottom/edgeStyle round only the top/bottom edges.
// cornerRadius applies a vertical-corner chamfer to the square profile.
export const def: ShapeDef = {
  kind: 'box',
  label: 'Box',
  category: 'basic',
  defaultSize: [20, 20, 20],
  defaultColor: '#e8562a',
  params: [
    { key: 'radius', label: 'Corner Radius', type: 'number' as const, default: 0, min: 0, step: 0.5 },
    { key: 'steps', label: 'Sphere Segments', type: 'int' as const, default: 8, min: 3, max: 64 },
    // cornerRadius: vertical-corner chamfer (shrinks square then offsets back).
    { key: 'cornerRadius', label: 'Vertical Corner Radius', type: 'number' as const, default: 0, min: 0, step: 0.5 },
    ...FILLET_PARAMS,
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const [w, d, h] = size
    const r = Math.min(num(params, 'radius', 0), Math.min(w, d, h) / 2)
    const steps = int(params, 'steps', 8, 3)
    const cornerRadius = num(params, 'cornerRadius', 0)
    const { top, bottom, style } = readFilletParams(params)

    // 'radius' > 0 → full corner rounding (all edges), keep old behavior.
    if (r > 0) {
      const ix = Math.max(w / 2 - r, 0)
      const iy = Math.max(d / 2 - r, 0)
      const iz = Math.max(h / 2 - r, 0)
      const centers: [number, number, number][] = []
      for (const sx of [-1, 0, 1]) {
        for (const sy of [-1, 0, 1]) {
          for (const sz of [-1, 0, 1]) {
            const onSurface = (sx === 0 ? false : true) || (sy === 0 ? false : true) || (sz === 0 ? false : true)
            if (!onSurface && !(sx === 0 && sy === 0 && sz === 0)) continue
            centers.push([ix * sx, iy * sy, iz * sz])
          }
        }
      }
      const spheres = centers.map((c) => Manifold.sphere(r, steps).translate([c[0], c[1], c[2]]))
      const m = Manifold.hull(spheres)
      return applyMirror(fitToSize(m, size), params)
    }

    // Build square profile, optionally with corner radius chamfer.
    // Profile is built at the final footprint so fitToSize is a no-op.
    const half = Math.max(w, d) / 2
    let profile: [number, number][]
    if (cornerRadius > 0) {
      const c = Math.min(cornerRadius, half)
      // Chamfered square: octagon at full footprint.
      // Each corner is cut: original corner (±h,±h) becomes two points
      // offset by c along each edge: (±(h−c),±h) and (±h,±(h−c)).
      const h2 = half
      const s = half - c
      profile = [
        [s, -h2], [h2, -s], [h2, s], [s, h2],
        [-s, h2], [-h2, s], [-h2, -s], [-s, -h2],
      ]
    } else {
      profile = [
        [-half, -half], [half, -half], [half, half], [-half, half],
      ]
    }

    const cs = new wasm.CrossSection([profile], 'EvenOdd')
    const m = roundedPrism(wasm, cs, h, { top, bottom, style })
    cs.delete() // roundedPrism does not consume its profile
    return applyMirror(fitToSize(m, size), params)
  },
}
