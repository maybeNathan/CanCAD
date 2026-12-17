// CanCAD — true minimum surface-to-surface distance between two tessellated meshes.
// Pure module (no THREE, no wasm): unit-testable and reusable by the viewport ruler
// (two-node selection measurement) and any future measure tool.
//
// Inputs are NON-INDEXED triangle soups: Float32Array of xyz triples, length % 9 === 0.
// Algorithm: sample points on each mesh (per triangle: 3 vertices + 3 edge midpoints +
// centroid), measure exact point-to-triangle distances against the other mesh (pruned by
// per-triangle AABBs), run both directions, then finish with an exact edge-edge pass
// (closest point between segment pairs, Ericson §5.1.9) so edge-interior closest pairs
// are recovered exactly. Closest pairs in curved-surface interiors are still approximated
// to sampling resolution — good enough for display, documented limitation.
//
// Perf guard: triangle soups are NEVER subsampled (dropping triangles of a small mesh
// used to destroy the result when the other mesh was huge). Instead:
// - the smaller mesh's samples are always swept against ALL triangles of the larger mesh
//   (exact direction — recovers vertex/face features of the small mesh);
// - the larger mesh's sample sweep against the smaller mesh's triangles is bounded by
//   uniformly subsampling the larger mesh's SAMPLES (stride over the sample array) when
//   samples(large) * tris(small) would exceed MAX_PAIR_OPS;
// - the edge-edge pass runs only when edgesA * edgesB <= MAX_EDGE_PAIRS, and every
//   candidate pair is pruned by its edge-AABB distance vs the current best.

export interface SurfaceHit {
  dist: number
  /** Closest point on mesh A (world coords). */
  pa: [number, number, number]
  /** Closest point on mesh B (world coords). */
  pb: [number, number, number]
}

const MAX_PAIR_OPS = 2_000_000
const MAX_EDGE_PAIRS = 4_000_000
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
 * All edges of a soup as segment pairs: Float32Array of 6 floats per edge
 * (ax,ay,az,bx,by,bz). 3 edges per triangle, no dedup (duplicate edges only
 * repeat pruned work, they never change the result).
 */
function soupEdges(pos: Float32Array, tris: number): Float32Array {
  const out = new Float32Array(tris * 18)
  let o = 0
  for (let t = 0; t < tris; t++) {
    const b = t * 9
    // edge a->b
    out[o++] = pos[b]; out[o++] = pos[b + 1]; out[o++] = pos[b + 2]
    out[o++] = pos[b + 3]; out[o++] = pos[b + 4]; out[o++] = pos[b + 5]
    // edge b->c
    out[o++] = pos[b + 3]; out[o++] = pos[b + 4]; out[o++] = pos[b + 5]
    out[o++] = pos[b + 6]; out[o++] = pos[b + 7]; out[o++] = pos[b + 8]
    // edge c->a
    out[o++] = pos[b + 6]; out[o++] = pos[b + 7]; out[o++] = pos[b + 8]
    out[o++] = pos[b]; out[o++] = pos[b + 1]; out[o++] = pos[b + 2]
  }
  return out
}

/** Per-edge AABBs of a segment-pair array: [minx,miny,minz,maxx,maxy,maxz] per edge. */
function edgeAABBs(edges: Float32Array): Float32Array {
  const n = edges.length / 6
  const out = new Float32Array(n * 6)
  for (let e = 0; e < n; e++) {
    const b = e * 6, o = e * 6
    out[o] = Math.min(edges[b], edges[b + 3])
    out[o + 1] = Math.min(edges[b + 1], edges[b + 4])
    out[o + 2] = Math.min(edges[b + 2], edges[b + 5])
    out[o + 3] = Math.max(edges[b], edges[b + 3])
    out[o + 4] = Math.max(edges[b + 1], edges[b + 4])
    out[o + 5] = Math.max(edges[b + 2], edges[b + 5])
  }
  return out
}

/** Squared distance between two AABBs (0 if they overlap). */
function aabbAABBDistSq(
  minx: number, miny: number, minz: number,
  maxx: number, maxy: number, maxz: number,
  min2x: number, min2y: number, min2z: number,
  max2x: number, max2y: number, max2z: number,
): number {
  const dx = minx > max2x ? minx - max2x : maxx < min2x ? min2x - maxx : 0
  const dy = miny > max2y ? miny - max2y : maxy < min2y ? min2y - maxy : 0
  const dz = minz > max2z ? minz - max2z : maxz < min2z ? min2z - maxz : 0
  return dx * dx + dy * dy + dz * dz
}

/**
 * Closest points between segment p1->q1 and segment p2->q2 (Ericson, Real-Time
 * Collision Detection §5.1.9 ClosestPtSegmentSegment). Returns squared distance;
 * writes the closest point on segment 1 into c1 and on segment 2 into c2.
 */
function segSegDistSq(
  p1x: number, p1y: number, p1z: number, q1x: number, q1y: number, q1z: number,
  p2x: number, p2y: number, p2z: number, q2x: number, q2y: number, q2z: number,
  c1: Float64Array, c2: Float64Array,
): number {
  const EPS = 1e-12
  const d1x = q1x - p1x, d1y = q1y - p1y, d1z = q1z - p1z
  const d2x = q2x - p2x, d2y = q2y - p2y, d2z = q2z - p2z
  const rx = p1x - p2x, ry = p1y - p2y, rz = p1z - p2z
  const a = d1x * d1x + d1y * d1y + d1z * d1z
  const e = d2x * d2x + d2y * d2y + d2z * d2z
  const f = d2x * rx + d2y * ry + d2z * rz
  let s: number, t: number
  if (a <= EPS && e <= EPS) {
    // Both segments degenerate to points.
    s = 0; t = 0
  } else if (a <= EPS) {
    // Segment 1 is a point: closest point on segment 2 to it.
    s = 0
    t = f / e
    if (t < 0) t = 0
    else if (t > 1) t = 1
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz
    if (e <= EPS) {
      // Segment 2 is a point.
      t = 0
      s = -c / a
      if (s < 0) s = 0
      else if (s > 1) s = 1
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z
      const denom = a * e - b * b // >= 0 by Cauchy-Schwarz; ~0 when parallel
      if (denom > 1e-24) {
        s = (b * f - c * e) / denom
        if (s < 0) s = 0
        else if (s > 1) s = 1
      } else {
        s = 0
      }
      t = (b * s + f) / e
      if (t < 0) {
        t = 0
        s = -c / a
        if (s < 0) s = 0
        else if (s > 1) s = 1
      } else if (t > 1) {
        t = 1
        s = (b - c) / a
        if (s < 0) s = 0
        else if (s > 1) s = 1
      }
    }
  }
  c1[0] = p1x + s * d1x; c1[1] = p1y + s * d1y; c1[2] = p1z + s * d1z
  c2[0] = p2x + t * d2x; c2[1] = p2y + t * d2y; c2[2] = p2z + t * d2z
  const dx = c1[0] - c2[0], dy = c1[1] - c2[1], dz = c1[2] - c2[2]
  return dx * dx + dy * dy + dz * dz
}

/**
 * Exact edge-edge pass: min distance over all pairs (edges of A, edges of B), each
 * pair pruned by its edge-AABB distance vs the current best. Updates `best`
 * (d2 + pa on A + pb on B) in place when a closer pair is found.
 */
function edgeEdgeSweep(
  edgesA: Float32Array, aabbsA: Float32Array, nA: number,
  edgesB: Float32Array, aabbsB: Float32Array, nB: number,
  best: { d2: number; pa: [number, number, number]; pb: [number, number, number] },
): void {
  const c1 = new Float64Array(3)
  const c2 = new Float64Array(3)
  for (let i = 0; i < nA; i++) {
    const o = i * 6
    for (let j = 0; j < nB; j++) {
      const p = j * 6
      if (aabbAABBDistSq(
        aabbsA[o], aabbsA[o + 1], aabbsA[o + 2], aabbsA[o + 3], aabbsA[o + 4], aabbsA[o + 5],
        aabbsB[p], aabbsB[p + 1], aabbsB[p + 2], aabbsB[p + 3], aabbsB[p + 4], aabbsB[p + 5],
      ) >= best.d2) continue
      const d2 = segSegDistSq(
        edgesA[o], edgesA[o + 1], edgesA[o + 2], edgesA[o + 3], edgesA[o + 4], edgesA[o + 5],
        edgesB[p], edgesB[p + 1], edgesB[p + 2], edgesB[p + 3], edgesB[p + 4], edgesB[p + 5],
        c1, c2,
      )
      if (d2 < best.d2) {
        best.d2 = d2
        best.pa[0] = c1[0]; best.pa[1] = c1[1]; best.pa[2] = c1[2]
        best.pb[0] = c2[0]; best.pb[1] = c2[1]; best.pb[2] = c2[2]
      }
    }
  }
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

/** Max sample x triangle tests for sweep 1 before its samples get strided (see minSurfaceDistance). */
const SWEEP1_MAX_OPS = 40_000_000

/** Uniformly stride a sample array (xyz triples) so samples x targetTris stays within maxOps. */
function strideSamples(samples: Float32Array, maxOps: number, targetTris: number): Float32Array {
  const total = samples.length / 3
  if (total * targetTris <= maxOps) return samples
  const keep = Math.max(1, Math.floor(maxOps / Math.max(1, targetTris)))
  const stride = Math.max(1, Math.ceil(total / keep))
  const count = Math.ceil(total / stride)
  const out = new Float32Array(count * 3)
  for (let i = 0, k = 0; i < total; i += stride, k++) {
    out[k * 3] = samples[i * 3]
    out[k * 3 + 1] = samples[i * 3 + 1]
    out[k * 3 + 2] = samples[i * 3 + 2]
  }
  return out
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

  // Smaller/larger by triangle count. Triangles of BOTH meshes are always kept;
  // the only subsampling allowed is a stride over the larger mesh's sample array.
  const aIsSmall = trisA <= trisB
  const smallPos = aIsSmall ? a : b
  const smallTris = aIsSmall ? trisA : trisB
  const largePos = aIsSmall ? b : a
  const largeTris = aIsSmall ? trisB : trisA

  const samplesSmall = sampleSoup(smallPos, smallTris)
  const aabbsSmall = triAABBs(smallPos, smallTris)
  const samplesLarge = sampleSoup(largePos, largeTris)
  const aabbsLarge = triAABBs(largePos, largeTris)

  const INF = Number.MAX_VALUE
  // Sweep 1 (exact): every sample of the small mesh against every triangle of the
  // large mesh, pruned by per-triangle AABBs. Never subsampled — this is what keeps
  // a small mesh's vertices/faces exact against a huge one.
  const bestS = { d2: INF, sx: 0, sy: 0, sz: 0, tx: 0, ty: 0, tz: 0 }
  // Sweep 1 is exact only while it is affordable: this runs on the UI thread every
  // time two parts are selected, and two big imported meshes (50k x 50k tris) would
  // be ~1e10 tests. Past SWEEP1_MAX_OPS the small mesh's samples are strided too
  // (both meshes are big then, so the answer is approximate either way). A small
  // part against a huge mesh (12 tris x 200k = 17M) stays exact.
  sweep(strideSamples(samplesSmall, SWEEP1_MAX_OPS, largeTris), largePos, aabbsLarge, largeTris, bestS)

  // Sweep 2: the larger mesh's samples against the smaller mesh's triangles. Bounded
  // by uniformly subsampling the larger mesh's SAMPLES (never its triangles).
  let sweep2 = samplesLarge
  if (samplesLarge.length * smallTris > MAX_PAIR_OPS) {
    const totalSamples = samplesLarge.length / 3
    const keep = Math.max(1, Math.floor(MAX_PAIR_OPS / (3 * smallTris)))
    const stride = Math.max(1, Math.ceil(totalSamples / keep))
    const count = Math.ceil(totalSamples / stride)
    const sub = new Float32Array(count * 3)
    let k = 0
    for (let s = 0; s < samplesLarge.length; s += stride * 3) {
      sub[k * 3] = samplesLarge[s]
      sub[k * 3 + 1] = samplesLarge[s + 1]
      sub[k * 3 + 2] = samplesLarge[s + 2]
      k++
    }
    sweep2 = sub
  }
  const bestL = { d2: INF, sx: 0, sy: 0, sz: 0, tx: 0, ty: 0, tz: 0 }
  sweep(sweep2, smallPos, aabbsSmall, smallTris, bestL)

  // Normalize to pa on A / pb on B and pick the better sweep.
  let d2: number, pa: [number, number, number], pb: [number, number, number]
  const bestSOnA = aIsSmall // sweep 1's sample side is A iff A is the small mesh
  if (bestL.d2 <= bestS.d2) {
    d2 = bestL.d2
    // bestL: sx.. on the large mesh, tx.. on the small mesh.
    if (bestSOnA) {
      pa = [bestL.tx, bestL.ty, bestL.tz]
      pb = [bestL.sx, bestL.sy, bestL.sz]
    } else {
      pa = [bestL.sx, bestL.sy, bestL.sz]
      pb = [bestL.tx, bestL.ty, bestL.tz]
    }
  } else {
    d2 = bestS.d2
    if (bestSOnA) {
      pa = [bestS.sx, bestS.sy, bestS.sz]
      pb = [bestS.tx, bestS.ty, bestS.tz]
    } else {
      pa = [bestS.tx, bestS.ty, bestS.tz]
      pb = [bestS.sx, bestS.sy, bestS.sz]
    }
  }

  // Exact edge-edge pass: recovers closest pairs in edge interiors (skipped when
  // both meshes are huge — the sampled result stands in that case). The best object
  // shares the pa/pb arrays, so point improvements land in pa/pb directly.
  const edgesA = trisA * 3
  const edgesB = trisB * 3
  if (edgesA * edgesB <= MAX_EDGE_PAIRS) {
    const segA = soupEdges(a, trisA)
    const segB = soupEdges(b, trisB)
    const best = { d2, pa, pb }
    edgeEdgeSweep(segA, edgeAABBs(segA), edgesA, segB, edgeAABBs(segB), edgesB, best)
    d2 = best.d2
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