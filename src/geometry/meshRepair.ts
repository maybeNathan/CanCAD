// Robust STL/OBJ → Manifold. Real-world STLs are often slightly broken (unwelded seams, duplicate or
// degenerate triangles, small holes, self-intersections). The old fallback was the convex hull of
// the points, which silently turned a broken part into a blob. Repair chain:
//   1. as-is (after manifold's merge())                                   → method 'none'
//   2. tolerant weld (1e-4 × bbox diagonal), drop degenerate, duplicate and
//      back-to-back (internal) triangles                                 → method 'weld'
//   3. hole fill: chain the boundary edges of the welded mesh into loops and triangulate each loop
//      (ear clipping in its best-fit plane) — exact for the common "a few triangles missing" case
//                                                                         → method 'fill'
//   4. voxel remesh: inside = majority vote of ray parity along X, Y and Z, smoothed occupancy,
//      Manifold.levelSet at 0.5 (approximate: details below ~maxDim/160 are lost) → method 'voxel'
import type { MeshAsset } from '../model/types'
import { voxelizeZParity, type ShellGrid } from './shell'

export type RepairMethod = 'none' | 'weld' | 'fill' | 'voxel'
export interface RepairReport {
  repaired: boolean
  method: RepairMethod
  tris: number
}

const reports = new Map<string, RepairReport>()
/** How the last build of this asset was made manifold (for UI toasts). */
export function lastRepairReport(assetId: string): RepairReport | undefined {
  return reports.get(assetId)
}

const VOXEL_RES = 160
const VOXEL_BUDGET = 4_000_000

export function repairToManifold(wasm: any, asset: MeshAsset, assetId = ''): { manifold: any; report: RepairReport } {
  const { Manifold, Mesh } = wasm
  const tryBuild = (pos: ArrayLike<number>, idx: ArrayLike<number>): any | null => {
    if (idx.length < 12) return null
    const mesh = new Mesh({ numProp: 3, vertProperties: Float32Array.from(pos), triVerts: Uint32Array.from(idx) })
    mesh.merge()
    try {
      const m = new Manifold(mesh)
      if (m.isEmpty()) {
        m.delete()
        return null
      }
      return m
    } catch {
      return null
    }
  }
  const done = (raw: any, method: RepairMethod) => {
    const manifold = method === 'voxel' ? raw : unionComponents(wasm, raw)
    const report: RepairReport = { repaired: method !== 'none', method, tris: manifold.numTri() }
    if (assetId) reports.set(assetId, report)
    return { manifold, report }
  }

  const direct = tryBuild(asset.positions, asset.indices)
  if (direct) return done(direct, 'none')

  const welded = weldAndClean(asset.positions, asset.indices)
  const w = tryBuild(welded.positions, welded.indices)
  if (w) return done(w, 'weld')

  const filled = fillHoles(welded.positions, welded.indices)
  if (filled) {
    const f = tryBuild(welded.positions, filled)
    if (f) return done(f, 'fill')
  }

  return done(voxelRemesh(wasm, asset.positions, asset.indices), 'voxel')
}

/** Multi-body STLs often contain overlapping shells (valid topology, but the overlap would count
 *  twice and confuses later CSG). Union the components when there are several (capped for speed). */
const MAX_UNION_PARTS = 400
const MAX_UNION_TRIS = 150_000 // decompose() alone takes seconds on huge meshes
function unionComponents(wasm: any, m: any): any {
  if (m.numTri() > MAX_UNION_TRIS) return m
  const parts = m.decompose()
  if (parts.length <= 1 || parts.length > MAX_UNION_PARTS) {
    for (const p of parts) p.delete()
    return m
  }
  const u = wasm.Manifold.union(parts)
  for (const p of parts) p.delete()
  m.delete()
  return u
}

/** Tolerant weld + removal of degenerate, duplicate and back-to-back triangle pairs. */
export function weldAndClean(pos: ArrayLike<number>, idx: ArrayLike<number>): { positions: number[]; indices: number[] } {
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < pos.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], pos[i + a])
      hi[a] = Math.max(hi[a], pos[i + a])
    }
  }
  const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1
  const tol = 1e-4 * diag
  const map = new Map<string, number>()
  const positions: number[] = []
  const remap = new Int32Array(pos.length / 3)
  for (let v = 0; v < pos.length / 3; v++) {
    const key = `${Math.round(pos[3 * v] / tol)},${Math.round(pos[3 * v + 1] / tol)},${Math.round(pos[3 * v + 2] / tol)}`
    let id = map.get(key)
    if (id === undefined) {
      id = positions.length / 3
      positions.push(pos[3 * v], pos[3 * v + 1], pos[3 * v + 2])
      map.set(key, id)
    }
    remap[v] = id
  }
  // unordered vertex-set key → triangles with that set (to drop duplicates / internal pairs)
  const seen = new Map<string, number[]>()
  const tris: Array<[number, number, number] | null> = []
  for (let f = 0; f < idx.length / 3; f++) {
    const a = remap[idx[3 * f]], b = remap[idx[3 * f + 1]], c = remap[idx[3 * f + 2]]
    if (a === b || b === c || a === c) continue // degenerate
    const key = [a, b, c].sort((p, q) => p - q).join(',')
    const list = seen.get(key)
    if (list) {
      // same orientation → plain duplicate (drop the new one); opposite → internal face pair (drop both)
      const prev = tris[list[0]]
      if (prev && sameOrientation(prev, [a, b, c])) continue
      if (prev) {
        tris[list[0]] = null
        seen.delete(key)
      }
      continue
    }
    seen.set(key, [tris.length])
    tris.push([a, b, c])
  }
  const indices: number[] = []
  for (const t of tris) if (t) indices.push(t[0], t[1], t[2])
  return { positions, indices }
}

const MAX_HOLE_LOOPS = 200
const MAX_LOOP_VERTS = 2000

/** Close the open boundary loops of a welded mesh. Returns the new index list, or null when the
 *  mesh has no holes, a boundary is non-manifold (a vertex with several open edges leaving it),
 *  or there are too many / too large holes to be a "slightly broken" part. */
export function fillHoles(pos: ArrayLike<number>, idx: ArrayLike<number>): number[] | null {
  const nv = pos.length / 3
  const key = (a: number, b: number) => a * nv + b
  const directed = new Set<number>()
  for (let f = 0; f < idx.length; f += 3) {
    for (let c = 0; c < 3; c++) directed.add(key(idx[f + c], idx[f + ((c + 1) % 3)]))
  }
  // boundary half-edge a→b: present, its twin b→a missing. next[a] = b along the boundary.
  const next = new Map<number, number>()
  for (let f = 0; f < idx.length; f += 3) {
    for (let c = 0; c < 3; c++) {
      const a = idx[f + c], b = idx[f + ((c + 1) % 3)]
      if (directed.has(key(b, a))) continue
      if (next.has(a)) return null // non-manifold boundary vertex
      next.set(a, b)
    }
  }
  if (next.size === 0) return null
  const out = Array.from(idx)
  const used = new Set<number>()
  let loops = 0
  for (const start of next.keys()) {
    if (used.has(start)) continue
    const loop: number[] = []
    let v = start
    while (!used.has(v)) {
      used.add(v)
      loop.push(v)
      const n = next.get(v)
      if (n === undefined || loop.length > MAX_LOOP_VERTS) return null
      v = n
    }
    if (v !== start || loop.length < 3) return null
    if (++loops > MAX_HOLE_LOOPS) return null
    // the patch runs opposite to the boundary direction
    loop.reverse()
    for (const t of triangulateLoop(pos, loop)) out.push(t[0], t[1], t[2])
  }
  return out
}

/** Ear-clip a closed 3D loop projected on its Newell plane; centroid-free fan as a fallback. */
function triangulateLoop(pos: ArrayLike<number>, loop: number[]): Array<[number, number, number]> {
  const P = (v: number) => [pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]]
  let nx = 0, ny = 0, nz = 0
  for (let i = 0; i < loop.length; i++) {
    const a = P(loop[i]), b = P(loop[(i + 1) % loop.length])
    nx += (a[1] - b[1]) * (a[2] + b[2])
    ny += (a[2] - b[2]) * (a[0] + b[0])
    nz += (a[0] - b[0]) * (a[1] + b[1])
  }
  // drop the dominant normal axis; keep handedness so the loop's winding is CCW in 2D
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz)
  const drop = az >= ax && az >= ay ? 2 : ay >= ax ? 1 : 0
  const sign = [nx, ny, nz][drop] >= 0 ? 1 : -1
  const u = (drop + 1) % 3, w = (drop + 2) % 3
  const pt = loop.map((v) => { const p = P(v); return [p[u], p[w] * sign] })
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const tris: Array<[number, number, number]> = []
  const rem = loop.map((_, i) => i)
  let guard = rem.length * rem.length
  while (rem.length > 3 && guard-- > 0) {
    let clipped = false
    for (let k = 0; k < rem.length; k++) {
      const i0 = rem[(k + rem.length - 1) % rem.length], i1 = rem[k], i2 = rem[(k + 1) % rem.length]
      const a = pt[i0], b = pt[i1], c = pt[i2]
      if (cross(a, b, c) <= 0) continue // reflex or degenerate
      let inside = false
      for (const j of rem) {
        if (j === i0 || j === i1 || j === i2) continue
        const p = pt[j]
        if (cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0) { inside = true; break }
      }
      if (inside) continue
      tris.push([loop[i0], loop[i1], loop[i2]])
      rem.splice(k, 1)
      clipped = true
      break
    }
    if (!clipped) break
  }
  if (rem.length === 3) {
    tris.push([loop[rem[0]], loop[rem[1]], loop[rem[2]]])
    return tris
  }
  // non-simple projection: fan over what is left
  for (let k = 1; k + 1 < rem.length; k++) tris.push([loop[rem[0]], loop[rem[k]], loop[rem[k + 1]]])
  return tris
}

function sameOrientation(p: [number, number, number], q: [number, number, number]): boolean {
  const i = p.indexOf(q[0])
  return p[(i + 1) % 3] === q[1]
}

/** Approximate watertight remesh of an arbitrary triangle soup. */
export function voxelRemesh(wasm: any, pos: ArrayLike<number>, idx: ArrayLike<number>): any {
  const { Manifold } = wasm
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < pos.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], pos[i + a])
      hi[a] = Math.max(hi[a], pos[i + a])
    }
  }
  const ext = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]]
  let h = Math.max(...ext) / VOXEL_RES || 1
  const dims = (hh: number) => ext.map((e) => Math.ceil(e / hh) + 4)
  while (dims(h).reduce((p, q) => p * q, 1) > VOXEL_BUDGET) h *= 1.15
  const [nx, ny, nz] = dims(h)
  const origin: [number, number, number] = [lo[0] - 2 * h, lo[1] - 2 * h, lo[2] - 2 * h]
  const n = nx * ny * nz
  const votes = new Uint8Array(n)

  // Ray parity along each axis: permute coordinates so that axis becomes "Z", voxelize, map back.
  const axes: Array<[number, number, number]> = [[0, 1, 2], [1, 2, 0], [2, 0, 1]]
  const N = [nx, ny, nz]
  for (const [ax, ay, az] of axes) {
    const p = new Float64Array(pos.length)
    for (let i = 0; i < pos.length; i += 3) {
      p[i] = pos[i + ax]
      p[i + 1] = pos[i + ay]
      p[i + 2] = pos[i + az]
    }
    const g: ShellGrid = { nx: N[ax], ny: N[ay], nz: N[az], h, origin: [origin[ax], origin[ay], origin[az]] }
    const occ = voxelizeZParity(p, idx, 3, g)
    const c = [0, 0, 0]
    for (let k = 0; k < g.nz; k++) {
      for (let j = 0; j < g.ny; j++) {
        for (let i = 0; i < g.nx; i++) {
          if (!occ[i + j * g.nx + k * g.nx * g.ny]) continue
          c[ax] = i
          c[ay] = j
          c[az] = k
          votes[c[0] + c[1] * nx + c[2] * nx * ny]++
        }
      }
    }
  }
  // occupancy (majority ≥ 2 of 3) then a 3×3×3 box blur → smooth field for levelSet
  const occ = new Float32Array(n)
  for (let i = 0; i < n; i++) occ[i] = votes[i] >= 2 ? 1 : 0
  const field = blur3(blur3(blur3(occ, nx, ny, nz, 1, nx), nx, ny, nz, nx, ny), nx, ny, nz, nx * ny, nz)

  const sdf = (q: number[]) => {
    const gx = (q[0] - origin[0]) / h - 0.5, gy = (q[1] - origin[1]) / h - 0.5, gz = (q[2] - origin[2]) / h - 0.5
    if (gx < 0 || gy < 0 || gz < 0 || gx > nx - 1 || gy > ny - 1 || gz > nz - 1) return -0.5
    const i = Math.min(nx - 2, Math.floor(gx)), j = Math.min(ny - 2, Math.floor(gy)), k = Math.min(nz - 2, Math.floor(gz))
    const fx = gx - i, fy = gy - j, fz = gz - k
    const s = nx * ny, b = i + j * nx + k * s
    const l = (o: number) => field[b + o]
    const c0 = (l(0) * (1 - fx) + l(1) * fx) * (1 - fy) + (l(nx) * (1 - fx) + l(nx + 1) * fx) * fy
    const c1 = (l(s) * (1 - fx) + l(s + 1) * fx) * (1 - fy) + (l(s + nx) * (1 - fx) + l(s + nx + 1) * fx) * fy
    return c0 * (1 - fz) + c1 * fz - 0.5
  }
  const bounds = { min: [...origin], max: [origin[0] + nx * h, origin[1] + ny * h, origin[2] + nz * h] }
  return Manifold.levelSet(sdf, bounds, h, 0)
}

function blur3(src: Float32Array, nx: number, ny: number, nz: number, step: number, len: number): Float32Array {
  const out = new Float32Array(src.length)
  const total = nx * ny * nz
  for (let i = 0; i < total; i++) {
    // position along the blurred axis
    const pos = Math.floor(i / step) % len
    let sum = src[i], cnt = 1
    if (pos > 0) { sum += src[i - step]; cnt++ }
    if (pos < len - 1) { sum += src[i + step]; cnt++ }
    out[i] = sum / cnt
  }
  return out
}
