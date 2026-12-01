import type { ShapeDef, ParamValue } from '../../model/types'
import { fitToSize, applyMirror } from '../kernel'
import { num, int, clamp } from './_helpers'

// Spring: helical coil built by sweeping a small circle along a helix path.
// Uses hull of consecutive spheres along the helix for accuracy.
export const def: ShapeDef = {
  kind: 'spring',
  label: 'Spring',
  category: 'extra',
  defaultSize: [20, 20, 30],
  defaultColor: '#b0b7bf',
  params: [
    { key: 'turns', label: 'Turns', type: 'number', default: 5, min: 1, max: 50, step: 0.5 },
    { key: 'wire', label: 'Wire', type: 'number', default: 0.12, min: 0.02, max: 0.5, step: 0.01 },
  ],
  build(wasm: any, size: [number, number, number], params: Record<string, ParamValue>) {
    const { Manifold } = wasm
    const turns = clamp(num(params, 'turns', 5), 1, 50)
    const wireFrac = clamp(num(params, 'wire', 0.12), 0.02, 0.5)
    const [w, d, h] = size

    const coilR = (Math.max(w, d) / 2) * (1 - wireFrac)
    const wireR = Math.max(w, d) / 2 * wireFrac
    const segmentsPerTurn = 24
    const totalSegments = Math.max(12, Math.round(turns * segmentsPerTurn))
    const segAngle = (2 * Math.PI * turns) / totalSegments
    const segHeight = h / totalSegments

    // Build hull of consecutive spheres along the helix.
    const spheres: any[] = []
    for (let i = 0; i <= totalSegments; i++) {
      const a = i * segAngle
      const x = coilR * Math.cos(a)
      const y = coilR * Math.sin(a)
      const z = i * segHeight
      spheres.push(Manifold.sphere(wireR, 8).translate([x, y, z]))
    }

    // Hull each consecutive PAIR (a short wire segment), then union the segments.
    // (Hulling all spheres at once would give one convex blob.)
    const segs: any[] = []
    for (let i = 0; i < spheres.length - 1; i++) segs.push(Manifold.hull([spheres[i], spheres[i + 1]]))
    const m = Manifold.union(segs)
    for (const s of segs) s.delete()
    for (const s of spheres) s.delete()

    return applyMirror(fitToSize(m, size), params)
  },
}
