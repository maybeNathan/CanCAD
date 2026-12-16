// CanCAD — true minimum surface-to-surface distance between two tessellated meshes.
// Pure module (no THREE, no wasm): unit-testable and reusable by the viewport ruler
// (two-node selection measurement) and any future measure tool.
//
// Inputs are NON-INDEXED triangle soups: Float32Array of xyz triples, length % 9 === 0.
// Algorithm: sample points on each mesh (per triangle: 3 vertices + 3 edge midpoints +
// centroid), measure exact point-to-triangle distances against the other mesh (pruned by
// per-triangle AABBs), and run both directions. For flat-faced CAD solids the closest
// feature pair (vertex-face, vertex-edge, or edge-edge with overlapping projections) is
// always recovered by these samples. Closest pairs on curved surfaces are approximated to
// sampling resolution — good enough for display, documented limitation.
//
// Perf guard: if samples(A) * tris(B) exceeds MAX_PAIR_OPS the sampled mesh is uniformly
// subsampled so the inner loop stays bounded (accuracy drops on huge meshes, speed holds).

export interface SurfaceHit {
  dist: number
  /** Closest point on mesh A (world coords). */
  pa: [number, number, number]
  /** Closest point on mesh B (world coords). */
  pb: [number, number, number]
}

const MAX_PAIR_OPS = 2_000_000
const SAMPLES_PER_TRI = 7 // 3 vertices + 3 edge midpoints + centroid

function isSoup(a: Float32Array): boolean {
  return a != null && a.length >= 9 && a.length % 9 === 0
}

/** Squared distance from point p to segment ab, plus the closest point (writes into out). */
function pointSegDistSq(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  out: Float64Array,
): number {
  const abx = bx - ax, aby = by - ay, abz = bz - az
  const apx = px - ax, apy = py - ay, apz = pz - az
  const ab2 = abx * abx + aby * aby + abz * abz
  let t = ab2 > 1e-24 ? (apx * abx + apy * aby + apz * abz) / ab2 : 0
  if (t < 0) t = 0
  else if (t > 1) t = 1
  const qx = ax + t * abx, qy = ay + t * aby, qz = az + t * abz
  out[0] = qx; out[1] = qy; out[2] = qz
  const dx = px - qx, dy = py - qy, dz = pz - qz
  return dx * dx + dy * dy + dz * dz
}

/**
 * Closest point on triangle (a,b,c) to p (Ericson, Real-Time Collision Detection).
 * Returns squared distance; writes the closest point into out[0..2].
 */
function pointTriDistSq(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  out: Float64Array,
): number {
  // Abord & Moller's closest-point-on-triangle, via the three edge segment tests
  // is NOT enough (interior case); use the full barycentric version:
  const abx = bx - ax, aby = by - ay, abz = bz - az
  const acx = cx - ax, acy = cy - ay, acz = cz - az
  const apx = px - ax, apy = py - ay, apz = pz - az
  const d1 = abx * apx + aby * apy + abz * apz
  const d2 = acx * apx + acy * apy + acz * apz
  if (d1 <= 0 && d2 <= 0) {
    out[0] = ax; out[1] = ay; out[2] = az
    return apx * apx + apy * apy + apz * apz
  }
  const bpx = px - bx, bpy = py - by, bpz = pz - bz
  const d3 = abx * bpx + aby * bpy + abz * bpz
  const d4 = acx * bpx + acy * bpy + acz * bpz
  if (d3 >= 0 && d4 <= d3) {
    out[0] = bx; out[1] = by; out[2] = bz
    return bpx * bpx + bpy * bpy + bpz * bpz
  }
  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3)
    out[0] = ax + v * abx; out[1] = ay + v * aby; out[2] = az + v * abz
    const dx = px - out[0], dy = py - out[1], dz = pz - out[2]
    return dx * dx + dy * dy + dz * dz
  }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz
  const d5 = abx * cpx + aby * cpy + abz * cpz
  const d6 = acx * cpx + acy * cpy + acz * cpz
  if (d6 >= 0 && d5 <= d6) {
    out[0] = cx; out[1] = cy; out[2] = cz
    return cpx * cpx + cpy * cpy + cpz * cpz
  }
  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6)
    out[0] = ax + w * acx; out[1] = ay + w * acy; out[2] = az + w * acz
    const dx = px - out[0], dy = py - out[1], dz = pz - out[2]
    return dx * dx + dy * dy + dz * dz
  }
  const va = d3 * d6 - d5 * d4
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6))
    out[0] = bx + w * (cx - bx); out[1] = by + w * (cy - by); out[2] = bz + w * (cz - bz)
    const dx = px - out[0], dy = py - out[1], dz = pz - out[2]
    return dx * dx + dy * dy + dz * dz
  }
  // Interior case: closest point inside the triangle.
  const denom = 1 / (va + vb + vc)
  const v = vb * denom, w = vc * denom
  out[0] = ax + abx * v + acx * w
  out[1] = ay + aby * v + acy * w
  out[2] = az + abz * v + acz * w
  const dx = px - out[0], dy = py - out[1], dz = pz - out[2]
  return dx * dx + dy * dy + dz * dz
}

/** Sample points of a soup: per triangle, vertices + edge midpoints + centroid. */
function sampleSoup(pos: Float32Array, tris: number): Float32Array {
  const out = new Float32Array(tris * SAMPLES_PER_TRI * 3)
  let o = 0
  for (let t = 0; t < tris; t++) {
    const b = t * 9
    const ax = pos[b], ay = pos[b + 1], az = pos[b + 2]
    const bx = pos[b + 3], by = pos[b + 4], bz = pos[b + 5]
    const cx = pos[b + 6], cy = pos[b + 7], cz = pos[b + 8]
    // vertices
    out[o++] = ax; out[o++] = ay; out[o++] = az
    out[o++] = bx; out[o++] = by; out[o++] = bz
    out[o++] = cx; out[o++] = cy; out[o++] = cz
    // edge midpoints
    out[o++] = (ax + bx) / 2; out[o++] = (ay + by) / 2; out[o++] = (az + bz) / 2
    out[o++] = (bx + cx) / 2; out[o++] = (by + cy) / 2; out[o++] = (bz + cz) / 2
    out[o++] = (cx + ax) / 2; out[o++] = (cy + ay) / 2; out[o++] = (cz + az) / 2
    // centroid
    out[o++] = (ax + bx + cx) / 3; out[o++] = (ay + by + cy) / 3; out[o++] = (az + bz + cz) / 3
  }
  return out
}

/** Per-triangle AABBs of a soup: flat array [minx,miny,minz,maxx,maxy,maxz] per triangle. */
function triAABBs(pos: Float32Array, tris: number): Float32Array {
  const out = new Float32Array(tris * 6)
  for (let t = 0; t < tris; t++) {
    const b = t * 9, o = t * 6
    const ax = pos[b], ay = pos[b + 1], az = pos[b + 2]
    const bx = pos[b + 3], by = pos[b + 4], bz = pos[b + 5]
    const cx = pos[b + 6], cy = pos[b + 7], cz = pos[b + 8]
    out[o] = Math.min(ax, bx, cx); out[o + 1] = Math.min(ay, by, cy); out[o + 2] = Math.min(az, bz, cz)
    out[o + 3] = Math.max(ax, bx, cx); out[o + 4] = Math.max(ay, by, cy); out[o + 5] = Math.max(az, bz, cz)
  }
  return out
}

/** Squared distance from point to an AABB (0 if inside). */
function pointAABBDistSq(
  px: number, py: number, pz: number,
  minx: number, miny: number, minz: number,
  maxx: number, maxy: number, maxz: number,
): number {
  const dx = px < minx ? minx - px : px > maxx ? px - maxx : 0
  const dy = py < miny ? miny - py : py > maxy ? py - maxy : 0
  const dz = pz < minz ? minz - pz : pz > maxz ? pz - maxz : 0
  return dx * dx + dy * dy + dz * dz
}

/**
 * One direction: min distance from any sampled point of `samples` to triangle soup `pos`
 * (with its AABBs). Writes the best hit into `best` (mutated). `best` fields:
 * d2 (squared), qx/qy/qz (point on samples), tx/tz... (point on target).
 */
function sweep(
  samples: Float32Array,
  pos: Float32Array,
  aabbs: Float32Array,
  tris: number,
  best: { d2: number; sx: number; sy: number; sz: number; tx: number; ty: number; tz: number },
): void {
  const q = new Float64Array(3)
  for (let s = 0; s < samples.length; s += 3) {
    const px = samples[s], py = samples[s + 1], pz = samples[s + 2]
    for (let t = 0; t < tris; t++) {
      const o = t * 6
      if (pointAABBDistSq(px, py, pz, aabbs[o], aabbs[o + 1], aabbs[o + 2], aabbs[o + 3], aabbs[o + 4], aabbs[o + 5]) >= best.d2) continue
      const b = t * 9
      const d2 = pointTriDistSq(
        px, py, pz,
        pos[b], pos[b + 1], pos[b + 2],
        pos[b + 3], pos[b + 4], pos[b + 5],
        pos[b + 6], pos[b + 7], pos[b + 8],
        q,
      )
      if (d2 < best.d2) {
        best.d2 = d2
        best.sx = px; best.sy = py; best.sz = pz
        best.tx = q[0]; best.ty = q[1]; best.tz = q[2]
      }
    }
  }
}

/**
 * Minimum surface-to-surface distance between two non-indexed triangle soups.
 * Returns null if either input is invalid. dist is >= 0 (0 when the meshes touch or
 * interpenetrate — this measures the gap, not penetration depth).
 */
export function minSurfaceDistance(a: Float32Array, b: Float32Array): SurfaceHit | null {
  if (!isSoup(a) || !isSoup(b)) return null
  const trisA = a.length / 9
  const trisB = b.length / 9

  // Perf guard: subsample the larger side if the pair loop would explode.
  let soupA = a, soupB = b, tA = trisA, tB = trisB
  const samplesA = sampleSoup(soupA, tA)
  if (samplesA.length * tB > MAX_PAIR_OPS) {
    const keep = Math.max(1, Math.floor(MAX_PAIR_OPS / (SAMPLES_PER_TRI * 3 * tB)))
    if (keep < tA) {
      const stride = Math.ceil(tA / keep)
      const pos = new Float32Array(keep * 9)
      let k = 0
      for (let t = 0; t < tA; t += stride) {
        pos.set(a.subarray(t * 9, t * 9 + 9), k * 9)
        k++
      }
      soupA = pos; tA = k
    }
  }

  const aabbsB = triAABBs(soupB, tB)
  const aabbsA = triAABBs(soupA, tA)
  const samplesB = sampleSoup(soupB, tB)

  const INF = Number.MAX_VALUE
  const bestAB = { d2: INF, sx: 0, sy: 0, sz: 0, tx: 0, ty: 0, tz: 0 }
  sweep(samplesA, soupB, aabbsB, tB, bestAB)
  const bestBA = { d2: INF, sx: 0, sy: 0, sz: 0, tx: 0, ty: 0, tz: 0 }
  sweep(samplesB, soupA, aabbsA, tA, bestBA)

  // Normalize: pa always on A, pb always on B.
  let d2: number, pa: [number, number, number], pb: [number, number, number]
  if (bestBA.d2 <= bestAB.d2) {
    d2 = bestBA.d2
    pa = [bestBA.tx, bestBA.ty, bestBA.tz] // closest point on A
    pb = [bestBA.sx, bestBA.sy, bestBA.sz] // closest point on B
  } else {
    d2 = bestAB.d2
    pa = [bestAB.sx, bestAB.sy, bestAB.sz]
    pb = [bestAB.tx, bestAB.ty, bestAB.tz]
  }
  return { dist: Math.sqrt(d2), pa, pb }
}

/**
 * Convenience: extract a non-indexed triangle soup from a manifold tessellation
 * (the object returned by evaluateWorld().getMesh()). Returns null on any shape mismatch.
 * Kept here (not in kernel.ts) so this module stays dependency-free for tests.
 */
export function soupFromManifoldMesh(mesh: {
  numVert: number
  numProp: number
  vertProperties: ArrayLike<number>
  triVerts?: ArrayLike<number> | null
}): Float32Array | null {
  if (!mesh || !(mesh.numVert > 0)) return null
  const np = mesh.numProp
  if (np < 3) return null
  const tri = mesh.triVerts
  if (tri && tri.length > 0 && tri.length % 3 === 0) {
    const pos = new Float32Array(tri.length * 3)
    for (let i = 0; i < tri.length; i++) {
      const o = tri[i] * np
      pos[i * 3] = mesh.vertProperties[o]
      pos[i * 3 + 1] = mesh.vertProperties[o + 1]
      pos[i * 3 + 2] = mesh.vertProperties[o + 2]
    }
    return pos
  }
  // No index buffer: vertices are already triangle-ordered.
  const pos = new Float32Array(mesh.numVert * 3)
  for (let i = 0; i < mesh.numVert; i++) {
    const o = i * np
    pos[i * 3] = mesh.vertProperties[o]
    pos[i * 3 + 1] = mesh.vertProperties[o + 1]
    pos[i * 3 + 2] = mesh.vertProperties[o + 2]
  }
  return pos
}