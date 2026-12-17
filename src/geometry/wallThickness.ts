// CanCAD — printability analysis: minimum wall thickness on world-space triangle soup.
// Pure math (no THREE). For each sampled face we cast a ray from its centroid
// straight INTO the material (along the negated face normal) and measure the
// distance to the first surface hit — that is the local wall thickness. Faces
// thinner than minWallMm are flagged for the viewport overlay.
//
// Method: Möller–Trumbore ray/triangle intersection against every triangle,
// with a per-triangle AABB slab pre-filter to keep dense meshes usable.
// Sampling is strided and capped (sampleLimit) so the check stays interactive
// on big models; unsampled faces are never flagged.
//
// Limits (v1, honest): open meshes (non-watertight) can produce rays that find
// no hit — those samples are skipped rather than reported as thin. Grazing
// rays near edges can over- or under-measure by a discretization sliver.

export interface WallThicknessOptions {
  /** Flag faces whose measured thickness is below this (mm). Default 1.2. */
  minWallMm?: number
  /** Max number of faces to raycast (strided subset). Default 6000. */
  sampleLimit?: number
  /** Ray origin offset into the material + minimum hit distance (mm). Default 1e-4. */
  rayEps?: number
}

export interface WallThicknessStats {
  /** Triangles in the input soup (raw count). */
  triCount: number
  /** Triangles actually raycast. */
  sampledTris: number
  /** Sampled faces below minWallMm. */
  flaggedTris: number
  /** Smallest measured thickness (mm) among samples; Infinity if none hit. */
  minThicknessMm: number
  /** Total area (mm²) of samples that found a hit. */
  sampledArea: number
  /** Area (mm²) of flagged faces. */
  flaggedArea: number
  /** flaggedArea / sampledArea * 100 (0 when nothing was measurable). */
  flaggedPct: number
}

export interface WallThicknessResult {
  /** Per-triangle flag (1 = too thin), length = raw triangle count. */
  flagged: Uint8Array
  stats: WallThicknessStats
}

const EPS = 1e-12

interface Tri {
  // Vertex positions (flat, 9 floats).
  p: Float32Array
  centroid: [number, number, number]
  normal: [number, number, number]
  area: number
  aabb: Float32Array // [minx,miny,minz,maxx,maxy,maxz]
}

export function analyzeWallThickness(
  positions: ArrayLike<number>,
  normals?: ArrayLike<number>,
  opts: WallThicknessOptions = {},
): WallThicknessResult {
  const minWallMm = opts.minWallMm ?? 1.2
  const sampleLimit = opts.sampleLimit ?? 6000
  const rayEps = opts.rayEps ?? 1e-4
  const nTri = Math.floor(positions.length / 9)
  const flagged = new Uint8Array(nTri)
  const stats: WallThicknessStats = {
    triCount: nTri,
    sampledTris: 0,
    flaggedTris: 0,
    minThicknessMm: Infinity,
    sampledArea: 0,
    flaggedArea: 0,
    flaggedPct: 0,
  }
  if (nTri === 0) return { flagged, stats }

  // ---- Pass 1: per-triangle data; skip degenerate/NaN. ----
  const tris: Tri[] = []
  const triIndex: number[] = [] // soup index -> tris[] slot
  const slotToSoup: number[] = [] // tris[] slot -> soup index
  for (let t = 0; t < nTri; t++) {
    const o = t * 9
    triIndex[t] = -1
    const p = new Float32Array(9)
    let bad = false
    for (let k = 0; k < 9; k++) {
      const v = positions[o + k]
      if (!Number.isFinite(v)) { bad = true; break }
      p[k] = v
    }
    if (bad) continue
    const ax = p[3] - p[0], ay = p[4] - p[1], az = p[5] - p[2]
    const bx = p[6] - p[0], by = p[7] - p[1], bz = p[8] - p[2]
    const cx = ay * bz - az * by
    const cy = az * bx - ax * bz
    const cz = ax * by - ay * bx
    const area = 0.5 * Math.hypot(cx, cy, cz)
    if (!(area > EPS)) continue // degenerate
    // Normal: shade attribute if usable, else geometric.
    let nx = 0, ny = 0, nz = 0
    if (normals && normals.length >= o + 9) {
      nx = normals[o + 6]; ny = normals[o + 7]; nz = normals[o + 8]
    }
    let len = Math.hypot(nx, ny, nz)
    if (!(len > EPS)) { nx = cx; ny = cy; nz = cz; len = Math.hypot(nx, ny, nz) }
    if (!(len > EPS)) continue
    const aabb = new Float32Array(6)
    for (let k = 0; k < 3; k++) {
      const x = p[k * 3], y = p[k * 3 + 1], z = p[k * 3 + 2]
      aabb[0] = k === 0 ? x : Math.min(aabb[0], x)
      aabb[1] = k === 0 ? y : Math.min(aabb[1], y)
      aabb[2] = k === 0 ? z : Math.min(aabb[2], z)
      aabb[3] = k === 0 ? x : Math.max(aabb[3], x)
      aabb[4] = k === 0 ? y : Math.max(aabb[4], y)
      aabb[5] = k === 0 ? z : Math.max(aabb[5], z)
    }
    triIndex[t] = tris.length
    slotToSoup.push(t)
    tris.push({
      p,
      centroid: [(p[0] + p[3] + p[6]) / 3, (p[1] + p[4] + p[7]) / 3, (p[2] + p[5] + p[8]) / 3],
      normal: [nx / len, ny / len, nz / len],
      area,
      aabb,
    })
  }
  if (tris.length === 0) return { flagged, stats }

  // ---- Pass 2: strided sample selection. ----
  const stride = Math.max(1, Math.ceil(tris.length / Math.max(1, sampleLimit)))
  const sampleSlots: number[] = []
  for (let i = 0; i < tris.length; i += stride) sampleSlots.push(i)

  // ---- Pass 3: raycast each sample into the material. ----
  for (const slot of sampleSlots) {
    const tri = tris[slot]
    const [cx, cy, cz] = tri.centroid
    const [nx, ny, nz] = tri.normal
    // Ray INTO the material: direction -normal, origin nudged inside.
    const ox = cx - nx * rayEps
    const oy = cy - ny * rayEps
    const oz = cz - nz * rayEps
    const dx = -nx, dy = -ny, dz = -nz
    let best = Infinity
    for (let j = 0; j < tris.length; j++) {
      const other = tris[j]
      // AABB slab pre-filter (infinite ray — conservative, cheap).
      const a = other.aabb
      let tmin = -Infinity, tmax = Infinity
      // X slab
      if (Math.abs(dx) < EPS) { if (ox < a[0] || ox > a[3]) continue }
      else {
        let t1 = (a[0] - ox) / dx, t2 = (a[3] - ox) / dx
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
        if (t1 > tmin) tmin = t1
        if (t2 < tmax) tmax = t2
        if (tmin > tmax) continue
      }
      if (Math.abs(dy) < EPS) { if (oy < a[1] || oy > a[4]) continue }
      else {
        let t1 = (a[1] - oy) / dy, t2 = (a[4] - oy) / dy
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
        if (t1 > tmin) tmin = t1
        if (t2 < tmax) tmax = t2
        if (tmin > tmax) continue
      }
      if (Math.abs(dz) < EPS) { if (oz < a[2] || oz > a[5]) continue }
      else {
        let t1 = (a[2] - oz) / dz, t2 = (a[5] - oz) / dz
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
        if (t1 > tmin) tmin = t1
        if (t2 < tmax) tmax = t2
        if (tmin > tmax) continue
      }
      // Möller–Trumbore.
      const q = other.p
      const e1x = q[3] - q[0], e1y = q[4] - q[1], e1z = q[5] - q[2]
      const e2x = q[6] - q[0], e2y = q[7] - q[1], e2z = q[8] - q[2]
      const hx = dy * e2z - dz * e2y
      const hy = dz * e2x - dx * e2z
      const hz = dx * e2y - dy * e2x
      const aa = e1x * hx + e1y * hy + e1z * hz
      if (Math.abs(aa) < EPS) continue // parallel
      const f = 1 / aa
      const sx = ox - q[0], sy = oy - q[1], sz = oz - q[2]
      const u = f * (sx * hx + sy * hy + sz * hz)
      if (u < -1e-9 || u > 1 + 1e-9) continue
      const qx = sy * e1z - sz * e1y
      const qy = sz * e1x - sx * e1z
      const qz = sx * e1y - sy * e1x
      const v = f * (dx * qx + dy * qy + dz * qz)
      if (v < -1e-9 || u + v > 1 + 1e-9) continue
      const t = f * (e2x * qx + e2y * qy + e2z * qz)
      if (t > rayEps && t < best) best = t
    }
    if (!Number.isFinite(best)) continue // open mesh / no hit — skip sample
    const thickness = best + rayEps // undo the inward origin offset
    stats.sampledTris++
    stats.sampledArea += tri.area
    if (thickness < stats.minThicknessMm) stats.minThicknessMm = thickness
    if (thickness < minWallMm - 1e-9) {
      flagged[slotToSoup[slot]] = 1
      stats.flaggedTris++
      stats.flaggedArea += tri.area
    }
  }
  stats.flaggedPct = stats.sampledArea > EPS ? (stats.flaggedArea / stats.sampledArea) * 100 : 0
  return { flagged, stats }
}

// Copy the positions of flagged triangles into a fresh triangle-soup array
// (for the viewport overlay mesh). Returns an empty array when nothing flagged.
export function collectThinPositions(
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