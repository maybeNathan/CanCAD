// Pure edge reference logic for B-rep fillet selection.
// Converts raw edge geometry into normalized, matchable references.

import type { EdgeRef, Vec3 } from '../model/types'

/** Compute a canonical EdgeRef from a raw edge (a→b), optionally normalized by size. */
export function edgeRefFor(
  a: Vec3,
  b: Vec3,
  size: Vec3,
  normalizeBy?: Vec3,
): EdgeRef {
  const mid: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
  const dir: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const len = Math.sqrt(dir[0] ** 2 + dir[1] ** 2 + dir[2] ** 2)
  const unitDir: Vec3 = len > 1e-12
    ? [dir[0] / len, dir[1] / len, dir[2] / len]
    : [0, 0, 1]

  if (normalizeBy) {
    return {
      mid: [mid[0] / normalizeBy[0], mid[1] / normalizeBy[1], mid[2] / normalizeBy[2]],
      dir: unitDir,
    }
  }
  return { mid, dir: unitDir }
}

/**
 * Match stored EdgeRef[] to a list of raw edges. For each ref, picks the edge
 * whose (denormalized) mid is nearest AND |dot(dir)| > 0.95, within tolerance
 * 0.05 × max(size). Skips refs with no match — never throws.
 *
 * @param edges — array of { a, b, mid } raw edge data
 * @param refs — EdgeRef[] to match against
 * @param normalizeBy — if set, denormalize ref mids before comparing
 * @returns array of indices into `edges` (one per ref, or -1 for no match)
 */
export function matchRefs(
  edges: { a: Vec3; b: Vec3; mid: Vec3 }[],
  refs: EdgeRef[],
  normalizeBy?: Vec3,
): number[] {
  const size = normalizeBy ?? [1, 1, 1]
  const maxDim = Math.max(size[0], size[1], size[2])
  const tolerance = 0.05 * maxDim

  const result: number[] = []

  for (const ref of refs) {
    // Denormalize the ref mid if it was normalized.
    const denormMid: Vec3 = normalizeBy
      ? [ref.mid[0] * normalizeBy[0], ref.mid[1] * normalizeBy[1], ref.mid[2] * normalizeBy[2]]
      : ref.mid

    let bestIdx = -1
    let bestDist = Infinity

    for (let i = 0; i < edges.length; i++) {
      const e = edges[i]
      const eMid = e.mid
      const eDir: Vec3 = [e.b[0] - e.a[0], e.b[1] - e.a[1], e.b[2] - e.a[2]]
      const eLen = Math.sqrt(eDir[0] ** 2 + eDir[1] ** 2 + eDir[2] ** 2)
      const unitEDir: Vec3 = eLen > 1e-12
        ? [eDir[0] / eLen, eDir[1] / eLen, eDir[2] / eLen]
        : [0, 0, 1]

      // Direction check: |dot(ref.dir, edge.dir)| > 0.95
      const dot = Math.abs(
        ref.dir[0] * unitEDir[0] +
        ref.dir[1] * unitEDir[1] +
        ref.dir[2] * unitEDir[2],
      )
      if (dot <= 0.95) continue

      // Distance check: denormalized mid nearest
      const dx = denormMid[0] - eMid[0]
      const dy = denormMid[1] - eMid[1]
      const dz = denormMid[2] - eMid[2]
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (dist < tolerance && dist < bestDist) {
        bestDist = dist
        bestIdx = i
      }
    }

    result.push(bestIdx)
  }

  return result
}
