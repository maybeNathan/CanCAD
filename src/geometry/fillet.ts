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

const FILL = 'EvenOdd' as const

export function roundedPrism(
  wasm: any,
  cs: any,                       // CrossSection
  height: number,
  opts: { top: number; bottom: number; style: 'round' | 'chamfer'; steps?: number },
): any /* Manifold */ {
  const { Manifold, CrossSection } = wasm
  const { top: rTop, bottom: rBot, style, steps: stepsN } = opts
  const steps = stepsN ?? (style === 'round' ? 8 : 1)

  // Zero radii → plain extrusion.
  if (rTop <= 0 && rBot <= 0) return cs.extrude(height)

  // Detect convexity on the original profile.
  const origArea = cs.area()
  const isConvex = origArea > 0
    && Math.abs(origArea - cs.hull().area()) < 1e-6

  // Save the raw polygon data before cs is deleted.
  const poly = cs.toPolygons()

  // Clamp: r_top + r_bottom ≤ height.
  let r1 = rBot, r2 = rTop
  if (r1 + r2 > height) {
    const s = height / (r1 + r2)
    r1 *= s; r2 *= s
  }

  // Clamp: if cs.offset(-r) is empty, binary-search the max valid r.
  const maxR = Math.max(r1, r2)
  if (maxR > 0) {
    let lo = 0, hi = maxR
    for (let iter = 0; iter < 12; iter++) {
      const mid = (lo + hi) / 2
      const tmp = new CrossSection(poly, FILL)
      const off = tmp.offset(-mid)
      tmp.delete()
      if (off && !off.isEmpty()) { lo = mid } else { hi = mid }
      off?.delete()
    }
    const best = lo
    if (r1 > best) r1 = best
    if (r2 > best) r2 = best
  }

  // ── Build bottom fillet ────────────────────────────────────────────
  const bottomParts: any[] = []
  for (let i = 0; i < steps; i++) {
    const z0 = (i / steps) * r1
    const z1 = ((i + 1) / steps) * r1
    const zm = (z0 + z1) / 2
    const d = style === 'round'
      ? r1 - Math.sqrt(Math.max(0, r1 * r1 - (r1 - zm) * (r1 - zm)))
      : r1 - zm
    const inset = clamp(d, 0, r1)

    const tmp = new CrossSection(poly, FILL)
    let off = tmp.offset(-inset)
    if (!off || off.isEmpty()) {
      tmp.delete()
      off = new CrossSection(poly, FILL)
    } else {
      tmp.delete()
    }
    bottomParts.push(off.extrude(z1 - z0).translate([0, 0, z0]))
  }
  cs.delete()

  let bottom: any
  if (isConvex) {
    bottom = Manifold.hull(bottomParts)
    bottomParts.forEach((p: any) => p.delete())
  } else {
    bottom = bottomParts[0]
    for (let i = 1; i < bottomParts.length; i++) {
      const prev = bottom
      bottom = Manifold.union(bottom, bottomParts[i])
      prev.delete()
      bottomParts[i].delete()
    }
  }

  // ── Reusable profile cross-section (copy of original) ──────────────
  const midCs = new CrossSection(poly, FILL)

  const midH = height - r1 - r2

  if (midH > 0.001) {
    // ── Middle plain section ─────────────────────────────────────────
    const mid = midCs.extrude(midH).translate([0, 0, r1])

    // ── Top fillet ───────────────────────────────────────────────────
    const topParts: any[] = []
    for (let i = 0; i < steps; i++) {
      const z0 = height - r2 + (i / steps) * r2
      const z1 = height - r2 + ((i + 1) / steps) * r2
      const zm = (z0 + z1) / 2
      const d = style === 'round'
        ? r2 - Math.sqrt(Math.max(0, r2 * r2 - (r2 - (height - zm)) * (r2 - (height - zm))))
        : r2 - (height - zm)
      const inset = clamp(d, 0, r2)

      const tmp = new CrossSection(midCs.toPolygons(), FILL)
      let off = tmp.offset(-inset)
      if (!off || off.isEmpty()) {
        tmp.delete()
        off = new CrossSection(midCs.toPolygons(), FILL)
      } else {
        tmp.delete()
      }
      topParts.push(off.extrude(z1 - z0).translate([0, 0, z0]))
    }

    let top: any
    if (isConvex) {
      top = Manifold.hull(topParts)
      topParts.forEach((p: any) => p.delete())
    } else {
      top = topParts[0]
      for (let i = 1; i < topParts.length; i++) {
        const prev = top
        top = Manifold.union(top, topParts[i])
        prev.delete()
        topParts[i].delete()
      }
    }

    // ── Union all three sections ─────────────────────────────────────
    // bottom is consumed by union(bottom, mid), so don't delete it again.
    let result = Manifold.union(bottom, mid)
    bottom.delete()
    mid.delete()
    const prev2 = result
    result = Manifold.union(result, top)
    prev2.delete()
    top.delete()
    midCs.delete()
    return result
  }

  // No middle section — union bottom + top directly.
  const topParts: any[] = []
  for (let i = 0; i < steps; i++) {
    const z0 = (i / steps) * r2
    const z1 = ((i + 1) / steps) * r2
    const zm = (z0 + z1) / 2
    const d = style === 'round'
      ? r2 - Math.sqrt(Math.max(0, r2 * r2 - (r2 - zm) * (r2 - zm)))
      : r2 - zm
    const inset = clamp(d, 0, r2)

    const tmp = new CrossSection(midCs.toPolygons(), FILL)
    let off = tmp.offset(-inset)
    if (!off || off.isEmpty()) {
      tmp.delete()
      off = new CrossSection(midCs.toPolygons(), FILL)
    } else {
      tmp.delete()
    }
    topParts.push(off.extrude(z1 - z0).translate([0, 0, z0]))
  }

  let top: any
  if (isConvex) {
    top = Manifold.hull(topParts)
    topParts.forEach((p: any) => p.delete())
  } else {
    top = topParts[0]
    for (let i = 1; i < topParts.length; i++) {
      const prev = top
      top = Manifold.union(top, topParts[i])
      prev.delete()
      topParts[i].delete()
    }
  }

  const all = [bottom, top]
  let result = all[0]
  for (let i = 1; i < all.length; i++) {
    const prev = result
    result = Manifold.union(result, all[i])
    prev.delete()
    all[i].delete()
  }
  midCs.delete()
  bottom.delete()
  return result
}

// ── Shape param specs ──────────────────────────────────────────────────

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
