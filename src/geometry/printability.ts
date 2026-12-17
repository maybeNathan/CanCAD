// CanCAD — printability analysis: FDM overhang detection on world-space triangle soup.
// Pure math (no THREE): takes positions + vertex normals, flags faces whose
// downward tilt exceeds a threshold, reports area statistics. Z is up (app
// convention); the build plate is z = 0 and faces fully on the plate are the
// first layer, so they are excluded from down-facing statistics.
//
// Definitions:
//   tilt(°) = angle of the face AWAY from vertical, i.e. asin(-nz) for
//   downward-facing faces. Vertical wall → 0°, horizontal ceiling → 90°.
//   A face is an overhang when tilt > thresholdDeg (default 45°, the common
//   FDM rule of thumb). Strict >: exactly-threshold faces are NOT flagged.

export interface OverhangOptions {
  /** Overhang threshold in degrees (tilt away from vertical). Default 45. */
  thresholdDeg?: number
  /** Faces with all vertices within this distance of z=0 are "on the plate". Default 0.01 mm. */
  plateEps?: number
}

export interface OverhangStats {
  /** Triangles processed (non-degenerate). */
  triCount: number
  /** Flagged (overhang) triangles. */
  flaggedTris: number
  /** Area (mm²) of down-facing, non-plate faces. */
  downwardArea: number
  /** Area (mm²) of flagged faces. */
  flaggedArea: number
  /** flaggedArea / downwardArea * 100 (0 when there is no down-facing area). */
  flaggedPct: number
  /** Largest tilt (°) among down-facing, non-plate faces (0 when none). */
  worstTiltDeg: number
}

export interface OverhangResult {
  /** Per-triangle flag (1 = overhang), length = triangle count. */
  flagged: Uint8Array
  stats: OverhangStats
}

const EPS = 1e-12

export function analyzeOverhangs(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  opts: OverhangOptions = {},
): OverhangResult {
  const thresholdDeg = opts.thresholdDeg ?? 45
  const plateEps = opts.plateEps ?? 0.01
  const nTri = Math.floor(Math.min(positions.length, normals.length) / 9)
  const flagged = new Uint8Array(nTri)
  let downwardArea = 0
  let flaggedArea = 0
  let flaggedTris = 0
  let worstTiltDeg = 0

  for (let t = 0; t < nTri; t++) {
    const o = t * 9
    // Geometric area via cross product (also our NaN/degenerate filter).
    const ax = positions[o + 3] - positions[o]
    const ay = positions[o + 4] - positions[o + 1]
    const az = positions[o + 5] - positions[o + 2]
    const bx = positions[o + 6] - positions[o]
    const by = positions[o + 7] - positions[o + 1]
    const bz = positions[o + 8] - positions[o + 2]
    const cx = ay * bz - az * by
    const cy = az * bx - ax * bz
    const cz2 = ax * by - ay * bx
    const area = 0.5 * Math.hypot(cx, cy, cz2)
    if (!(area > EPS)) continue // degenerate or NaN — skip

    // Shade normal from the attribute (flat shading: all 3 equal). Fall back to
    // the geometric normal if the attribute is missing/zero.
    let nx = normals[o + 6]
    let ny = normals[o + 7]
    let nz = normals[o + 8]
    let len = Math.hypot(nx, ny, nz)
    if (!(len > EPS)) {
      nx = cx; ny = cy; nz = cz2
      len = Math.hypot(nx, ny, nz)
      if (!(len > EPS)) continue
    }
    nz /= len
    if (nz >= -1e-6) continue // not down-facing

    // On the plate? All three vertices within plateEps of z = 0 → first layer.
    if (
      Math.abs(positions[o + 2]) <= plateEps &&
      Math.abs(positions[o + 5]) <= plateEps &&
      Math.abs(positions[o + 8]) <= plateEps
    ) {
      continue
    }

    const tilt = Math.asin(Math.min(1, -nz)) / (Math.PI / 180)
    downwardArea += area
    if (tilt > worstTiltDeg) worstTiltDeg = tilt
    if (tilt > thresholdDeg + 1e-9) {
      flagged[t] = 1
      flaggedTris++
      flaggedArea += area
    }
  }

  return {
    flagged,
    stats: {
      triCount: nTri,
      flaggedTris,
      downwardArea,
      flaggedArea,
      flaggedPct: downwardArea > EPS ? (flaggedArea / downwardArea) * 100 : 0,
      worstTiltDeg,
    },
  }
}

// Copy the positions of flagged triangles into a fresh triangle-soup array
// (for the viewport overlay mesh). Returns an empty array when nothing flagged.
export function collectFlaggedPositions(
  positions: ArrayLike<number>,
  flagged: Uint8Array,
): Float32Array {
  let count = 0
  for (let i = 0; i < flagged.length; i++) if (flagged[i]) count++
  const out = new Float32Array(count * 9)
  let w = 0
  for (let t = 0; t < flagged.length; t++) {
    if (!flagged[t]) continue
    const o = t * 9
    for (let k = 0; k < 9; k++) out[w + k] = positions[o + k]
    w += 9
  }
  return out
}