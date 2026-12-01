// Rounded edge filleting and chamfering for prism-like extrusions.
//
// `roundedPrism` takes a 2D CrossSection and builds an extrusion whose top
// and bottom edges are rounded (quarter-circle profile) or chamfered (45°).
//
// Method — works for ANY profile including non-convex star / heart / text:
//   1. Split the edge zone into N thin layers (steps).
//   2. For each layer compute the inset d(z) and offset the profile.
//   3. Build thin extrusions at each layer height.
//   4. For convex profiles: hull the layers → smooth band.
//      For non-convex: union the layers → stepped but robust.
//   5. Middle section is a plain extrusion of the original profile.
//   6. Union everything, delete intermediates.
//
// Radii are in REAL mm. The profile is built at the FINAL footprint size
// so fitToSize becomes ~identity.

import type { ParamValue } from '../model/types'
import { num, clamp } from './shapes/_helpers'


/**
 * Extrude `cs` from z=0 to z=height with its bottom/top edges rounded (quarter circle of
 * radius r) or chamfered (45°, size r). Radii are real mm, clamped so r_top + r_bottom ≤ height
 * and so the inset profile still exists.
 *  - Convex profile: exact smooth band = Manifold.hull of the inset rings at each level.
 *  - Non-convex (star, heart, text…): stacked slabs, each extruded at its mid-level inset.
 * Ownership: does NOT delete `cs` — the caller keeps and frees it. Returns a new Manifold.
 */
export function roundedPrism(
  wasm: any,
  cs: any, // CrossSection
  height: number,
  opts: { top: number; bottom: number; style: 'round' | 'chamfer'; steps?: number },
): any /* Manifold */ {
  const { Manifold } = wasm
  let rB = Math.max(0, opts.bottom || 0)
  let rT = Math.max(0, opts.top || 0)
  if (rB <= 0 && rT <= 0) return cs.extrude(height)
  if (rB + rT > height) {
    const k = height / (rB + rT)
    rB *= k
    rT *= k
  }
  const fits = (r: number): boolean => {
    const o = cs.offset(-r, 'Round')
    const ok = !o.isEmpty()
    o.delete()
    return ok
  }
  const limit = (r: number): number => {
    if (r <= 0 || fits(r)) return r
    let lo = 0
    let hi = r
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2
      if (fits(mid)) lo = mid
      else hi = mid
    }
    return lo * 0.999
  }
  rB = limit(rB)
  rT = limit(rT)
  if (rB <= 0 && rT <= 0) return cs.extrude(height)

  const style = opts.style === 'chamfer' ? 'chamfer' : 'round'
  const steps = Math.max(1, opts.steps ?? (style === 'round' ? 8 : 1))
  // t = height above (or below) the filleted face, 0..r. Inset is r at the face, 0 at t = r.
  const inset = (r: number, t: number): number =>
    style === 'round' ? r - Math.sqrt(Math.max(0, r * r - (r - t) * (r - t))) : r - t

  const levels: { z: number; d: number }[] = []
  if (rB > 0) for (let i = 0; i <= steps; i++) { const t = (i / steps) * rB; levels.push({ z: t, d: inset(rB, t) }) }
  else levels.push({ z: 0, d: 0 })
  if (rT > 0) for (let i = steps; i >= 0; i--) { const t = (i / steps) * rT; levels.push({ z: height - t, d: inset(rT, t) }) }
  else levels.push({ z: height, d: 0 })

  const hull = cs.hull()
  const convex = Math.abs(cs.area() - hull.area()) < 1e-6 * Math.max(1, cs.area())
  hull.delete()

  if (convex) {
    const pts: [number, number, number][] = []
    for (const { z, d } of levels) {
      const o = d > 1e-9 ? cs.offset(-d, 'Round') : cs.translate([0, 0])
      for (const ring of o.toPolygons()) for (const p of ring) pts.push([p[0], p[1], z])
      o.delete()
    }
    return Manifold.hull(pts)
  }

  const slabs: any[] = []
  for (let i = 0; i + 1 < levels.length; i++) {
    const a = levels[i]
    const b = levels[i + 1]
    const dz = b.z - a.z
    if (dz <= 1e-9) continue
    const d = (a.d + b.d) / 2
    const o = d > 1e-9 ? cs.offset(-d, 'Round') : cs.translate([0, 0])
    const e = o.extrude(dz)
    slabs.push(e.translate([0, 0, a.z]))
    e.delete()
    o.delete()
  }
  const out = Manifold.union(slabs)
  for (const m of slabs) m.delete()
  return out
}

export const FILLET_PARAMS = [
  { key: 'filletTop', label: 'Top edge radius', type: 'number' as const, default: 0, min: 0, step: 0.5 },
  { key: 'filletBottom', label: 'Bottom edge radius', type: 'number' as const, default: 0, min: 0, step: 0.5 },
  { key: 'edgeStyle', label: 'Edge style', type: 'select' as const, default: 'round', options: ['round', 'chamfer'] },
]

/** Read fillet params from a shape's params record, with backward compat for old 'bevel'. */
export function readFilletParams(params: Record<string, ParamValue>): {
  top: number; bottom: number; style: 'round' | 'chamfer'
} {
  const top = num(params, 'filletTop', num(params, 'bevel', 0))
  const bottom = num(params, 'filletBottom', 0)
  const style = (params?.edgeStyle === 'chamfer' || params?.edgeStyle === 'round')
    ? params.edgeStyle : 'round'
  return { top, bottom, style }
}
