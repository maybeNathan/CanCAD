// CanCAD — printability analysis: FDM overhang detection on world-space triangle soup.
// Pure math (no THREE): takes positions + vertex normals, flags faces whose
// downward tilt exceeds a threshold, reports area statistics. Z is up (app
// convention). The build plate is the LOWEST point of the part being checked
// (plateZ), not automatically z = 0: a part raised above the workplane rests on
// its own bottom face, so faces fully on the plate are the first layer and are
// excluded from down-facing statistics.
//
// Definitions:
//   tilt(°) = angle of the face AWAY from vertical, i.e. asin(-nz) for
//   downward-facing faces. Vertical wall → 0°, horizontal ceiling → 90°.
//   A face is an overhang when tilt > thresholdDeg (default 45°, the common
//   FDM rule of thumb). Strict >: exactly-threshold faces are NOT flagged.

export interface OverhangOptions {
  /** Overhang threshold in degrees (tilt away from vertical). Default 45. */
  thresholdDeg?: number
  /** Faces with all vertices within this distance of the plate are "on the plate". Default 0.01 mm. */
  plateEps?: number
  /**
   * z of the build plate (mm). Default: the lowest point of the part being
   * checked — the minimum z over all input positions — so a part sitting above
   * (or below) the workplane is measured against its own bottom face. When the
   * soup has no extent above that minimum (a lone ceiling, or a soup of test
   * triangles lying in one plane) nothing rests on a plate, so it falls back to
   * z = 0.
   */
  plateZ?: number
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

// Lowest / highest z in a triangle soup, skipping non-finite entries. Returns 0
// for an empty (or all-NaN) soup.
function zExtent(positions: ArrayLike<number>): { min: number; max: number } {
  let min = Infinity
  let max = -Infinity
  for (let i = 2; i < positions.length; i += 3) {
    const z = positions[i]
    if (!Number.isFinite(z)) continue
    if (z < min) min = z
    if (z > max) max = z
  }
  if (!Number.isFinite(min)) return { min: 0, max: 0 }
  return { min, max }
}

export function analyzeOverhangs(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  opts: OverhangOptions = {},
): OverhangResult {
  const thresholdDeg = opts.thresholdDeg ?? 45
  const plateEps = opts.plateEps ?? 0.01
  const { min: zMin, max: zMax } = zExtent(positions)
  // The plate is the part's lowest point — but only when the part actually
  // extends above it. A soup lying in a single plane (a lone ceiling, or a flat
  // sheet of test triangles) rests on nothing, so keep the old z = 0 plate.
  const plateZ = opts.plateZ ?? (zMax > zMin + plateEps ? zMin : 0)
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

    // On the plate? All three vertices within plateEps of the plate → first layer.
    if (
      Math.abs(positions[o + 2] - plateZ) <= plateEps &&
      Math.abs(positions[o + 5] - plateZ) <= plateEps &&
      Math.abs(positions[o + 8] - plateZ) <= plateEps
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