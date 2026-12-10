// Shell / hollow (NodeBase.shell). Works on ANY manifold — parametric shapes, groups and imported
// STL meshes alike — so it cannot rely on OpenCascade, and manifold's minkowskiDifference is far too
// slow (~1–2 ms per triangle). Instead we build a voxel signed-distance field whose cost scales with
// the grid, not the triangle count:
//   1. inside/outside per voxel by Z-ray parity (one ray per XY column, hits from every triangle)
//   2. exact Euclidean distance transform (Felzenszwalb–Huttenlocher) → distance to the outside
//   3. inner cavity = Manifold.levelSet(distance − thickness), result = solid − cavity
// The OUTER surface is the untouched original mesh; only the cavity wall is voxel-accurate: exact on
// flat faces, ≈ +h/4 too thick on curved/diagonal ones (h = thickness/4 unless the budget coarsens it).
// open 'top' / 'bottom': voxels beyond that face count as inside for the distance transform, so
// the face isn't a wall and the cavity breaks through it (cup / tray instead of a closed hollow).
//
// Contract: returns a NEW manifold (caller frees the input), never throws for valid input; if the
// wall is too thick for any cavity to exist, returns an unchanged copy.
import type { ShellSpec } from '../model/types'

/** Max voxels in the SDF grid (memory ≈ 13 bytes/voxel; levelSet time scales with this). */
export const SHELL_VOXEL_BUDGET = 3_000_000
/** Target voxel size relative to the wall thickness (smaller = more accurate wall). */
const CELLS_PER_WALL = 4

const INF = 1e20

export interface ShellGrid {
  nx: number
  ny: number
  nz: number
  h: number
  origin: [number, number, number]
}

export function shellManifold(wasm: any, m: any, spec: ShellSpec): any {
  const t = spec.thickness
  if (!(t > 0) || m.isEmpty()) return m.translate([0, 0, 0])
  try {
    const inner = shellCavity(wasm, m, spec)
    if (!inner) return m.translate([0, 0, 0])
    try {
      return m.subtract(inner)
    } finally {
      inner.delete()
    }
  } catch (err) {
    console.warn('shell: failed, leaving the part solid:', err)
    return m.translate([0, 0, 0])
  }
}

/** The cavity solid that shellManifold subtracts (null when no cavity fits). Exported for tests. */
export function shellCavity(wasm: any, m: any, spec: ShellSpec): any | null {
  const { Manifold } = wasm
  const t = spec.thickness
  const bb = m.boundingBox()
  const min = [bb.min[0], bb.min[1], bb.min[2]]
  const max = [bb.max[0], bb.max[1], bb.max[2]]
  const ext = [max[0] - min[0], max[1] - min[1], max[2] - min[2]]

  // Grid spacing: aim for CELLS_PER_WALL cells across the wall, coarsen to fit the budget.
  let h = t / CELLS_PER_WALL
  const cellsFor = (hh: number) => {
    const p = 3 * hh
    return Math.ceil((ext[0] + 2 * p) / hh) * Math.ceil((ext[1] + 2 * p) / hh) * Math.ceil((ext[2] + 2 * p) / hh)
  }
  while (cellsFor(h) > SHELL_VOXEL_BUDGET) h *= 1.15
  const pad = 3 * h
  const origin: [number, number, number] = [min[0] - pad, min[1] - pad, min[2] - pad]
  const nx = Math.ceil((ext[0] + 2 * pad) / h)
  const ny = Math.ceil((ext[1] + 2 * pad) / h)
  const nz = Math.ceil((ext[2] + 2 * pad) / h)
  const grid: ShellGrid = { nx, ny, nz, h, origin }

  const mesh = m.getMesh()
  const inside = voxelizeZParity(mesh.vertProperties, mesh.triVerts, mesh.numProp, grid)

  // Open faces: everything beyond the face is "inside" so it never acts as a wall.
  if (spec.open === 'top' || spec.open === 'bottom') {
    const zFace = spec.open === 'top' ? max[2] - h / 4 : min[2] + h / 4
    const sxy = nx * ny
    for (let k = 0; k < nz; k++) {
      const zc = origin[2] + (k + 0.5) * h
      if (spec.open === 'top' ? zc > zFace : zc < zFace) inside.fill(1, k * sxy, (k + 1) * sxy)
    }
  }

  const dist = distanceToOutside(inside, grid) // mm, from voxel center to the surface (approx.)
  let maxD = 0
  for (let i = 0; i < dist.length; i++) if (dist[i] > maxD) maxD = dist[i]
  if (maxD <= t + h * 0.25) return null // wall too thick: no cavity

  // The EDT is quantized to voxel centers, which makes curved cavity walls lumpy. A binomial
  // [1 2 1]/4 smoothing preserves linear fields (flat walls stay exact) and removes the lumps.
  smoothField(dist, grid, 2)

  const sdf = (p: number[]) => sampleTrilinear(dist, grid, p[0], p[1], p[2]) - t
  const bounds = {
    min: [origin[0], origin[1], origin[2]],
    max: [origin[0] + nx * h, origin[1] + ny * h, origin[2] + nz * h],
  }
  const inner = Manifold.levelSet(sdf, bounds, h, 0)
  if (inner.isEmpty()) {
    inner.delete()
    return null
  }
  return inner
}

/**
 * Inside/outside per voxel center by Z-ray parity. Each XY column center casts a ray along +Z and
 * records the z of every triangle it crosses; centers between hit pairs are inside.
 * Column centers are jittered by a tiny irrational offset so rays never hit edges/vertices exactly.
 */
export function voxelizeZParity(
  pos: ArrayLike<number>,
  tris: ArrayLike<number>,
  stride: number,
  grid: ShellGrid,
): Uint8Array {
  const { nx, ny, nz, h, origin } = grid
  const jx = 1e-4 * h * Math.SQRT2
  const jy = 1e-4 * h * Math.sqrt(3)
  const hits: (number[] | undefined)[] = new Array(nx * ny)
  const nTri = tris.length / 3
  for (let f = 0; f < nTri; f++) {
    const a = tris[3 * f] * stride, b = tris[3 * f + 1] * stride, c = tris[3 * f + 2] * stride
    const x0 = pos[a], y0 = pos[a + 1], z0 = pos[a + 2]
    const x1 = pos[b], y1 = pos[b + 1], z1 = pos[b + 2]
    const x2 = pos[c], y2 = pos[c + 1], z2 = pos[c + 2]
    const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
    if (det === 0) continue // vertical in XY: a Z ray can't cross it
    const i0 = Math.max(0, Math.floor((Math.min(x0, x1, x2) - origin[0]) / h - 0.5))
    const i1 = Math.min(nx - 1, Math.ceil((Math.max(x0, x1, x2) - origin[0]) / h - 0.5))
    const j0 = Math.max(0, Math.floor((Math.min(y0, y1, y2) - origin[1]) / h - 0.5))
    const j1 = Math.min(ny - 1, Math.ceil((Math.max(y0, y1, y2) - origin[1]) / h - 0.5))
    for (let j = j0; j <= j1; j++) {
      const cy = origin[1] + (j + 0.5) * h + jy
      for (let i = i0; i <= i1; i++) {
        const cx = origin[0] + (i + 0.5) * h + jx
        // barycentric coordinates of (cx, cy) in the XY projection
        const u = ((cx - x0) * (y2 - y0) - (x2 - x0) * (cy - y0)) / det
        const v = ((x1 - x0) * (cy - y0) - (cx - x0) * (y1 - y0)) / det
        if (u < 0 || v < 0 || u + v > 1) continue
        const z = z0 + u * (z1 - z0) + v * (z2 - z0)
        const col = i + j * nx
        const list = hits[col]
        if (list) list.push(z)
        else hits[col] = [z]
      }
    }
  }
  const sxy = nx * ny
  const inside = new Uint8Array(sxy * nz)
  for (let col = 0; col < sxy; col++) {
    const list = hits[col]
    if (!list || list.length < 2) continue
    list.sort((p, q) => p - q)
    // fill voxel centers between hit pairs (0-1, 2-3, …); a stray odd hit at the end is ignored
    for (let p = 0; p + 1 < list.length; p += 2) {
      const k0 = Math.max(0, Math.ceil((list[p] - origin[2]) / h - 0.5))
      const k1 = Math.min(nz - 1, Math.floor((list[p + 1] - origin[2]) / h - 0.5))
      for (let k = k0; k <= k1; k++) inside[col + k * sxy] = 1
    }
  }
  return inside
}

/** Distance (mm) from each voxel center to the surface, ≈ EDT to the nearest outside voxel − h/2.
 *  Outside voxels get −h/2. */
export function distanceToOutside(inside: Uint8Array, grid: ShellGrid): Float32Array {
  const { nx, ny, nz, h } = grid
  const sxy = nx * ny
  const d = new Float64Array(inside.length)
  for (let i = 0; i < inside.length; i++) d[i] = inside[i] ? INF : 0
  const nmax = Math.max(nx, ny, nz)
  const f = new Float64Array(nmax)
  const out = new Float64Array(nmax)
  const v = new Int32Array(nmax)
  const z = new Float64Array(nmax + 1)
  const pass = (n: number, start: number, step: number) => {
    for (let q = 0; q < n; q++) f[q] = d[start + q * step]
    edt1d(f, n, out, v, z)
    for (let q = 0; q < n; q++) d[start + q * step] = out[q]
  }
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) pass(nx, j * nx + k * sxy, 1)
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) pass(ny, i + k * sxy, nx)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) pass(nz, i + j * nx, sxy)
  const res = new Float32Array(inside.length)
  for (let i = 0; i < inside.length; i++) {
    res[i] = inside[i] ? (d[i] >= INF ? INF : Math.sqrt(d[i]) * h - h / 2) : -h / 2
  }
  return res
}

// 1-D squared-distance transform of a sampled function (Felzenszwalb & Huttenlocher 2012).
// INF samples are skipped when building the lower envelope.
function edt1d(f: Float64Array, n: number, out: Float64Array, v: Int32Array, z: Float64Array) {
  let k = -1
  for (let q = 0; q < n; q++) {
    if (f[q] >= INF) continue
    if (k < 0) {
      k = 0
      v[0] = q
      z[0] = -Infinity
      z[1] = Infinity
      continue
    }
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
    while (s <= z[k]) {
      k--
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
    }
    k++
    v[k] = q
    z[k] = s
    z[k + 1] = Infinity
  }
  if (k < 0) {
    for (let q = 0; q < n; q++) out[q] = INF
    return
  }
  k = 0
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++
    const dq = q - v[k]
    out[q] = dq * dq + f[v[k]]
  }
}

export function sampleTrilinear(d: Float32Array, grid: ShellGrid, x: number, y: number, z: number): number {
  const { nx, ny, nz, h, origin } = grid
  const gx = (x - origin[0]) / h - 0.5
  const gy = (y - origin[1]) / h - 0.5
  const gz = (z - origin[2]) / h - 0.5
  if (gx < 0 || gy < 0 || gz < 0 || gx > nx - 1 || gy > ny - 1 || gz > nz - 1) return -h
  const i = Math.min(nx - 2, Math.floor(gx)), j = Math.min(ny - 2, Math.floor(gy)), k = Math.min(nz - 2, Math.floor(gz))
  const fx = gx - i, fy = gy - j, fz = gz - k
  const sxy = nx * ny
  const b = i + j * nx + k * sxy
  const c = (o: number) => Math.min(d[b + o], 1e6)
  const c00 = c(0) * (1 - fx) + c(1) * fx
  const c10 = c(nx) * (1 - fx) + c(nx + 1) * fx
  const c01 = c(sxy) * (1 - fx) + c(sxy + 1) * fx
  const c11 = c(sxy + nx) * (1 - fx) + c(sxy + nx + 1) * fx
  return (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz
}

/** In-place separable binomial smoothing ([1 2 1]/4 per axis, `passes` times). Values are clamped
 *  to 1e6 first so far-away INF regions don't poison neighbours. */
export function smoothField(d: Float32Array, grid: ShellGrid, passes: number) {
  const { nx, ny, nz } = grid
  const sxy = nx * ny
  for (let i = 0; i < d.length; i++) if (d[i] > 1e6) d[i] = 1e6
  const nmax = Math.max(nx, ny, nz)
  const line = new Float32Array(nmax)
  const run = (n: number, start: number, step: number) => {
    for (let q = 0; q < n; q++) line[q] = d[start + q * step]
    for (let q = 1; q < n - 1; q++) d[start + q * step] = 0.25 * line[q - 1] + 0.5 * line[q] + 0.25 * line[q + 1]
  }
  for (let p = 0; p < passes; p++) {
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) run(nx, j * nx + k * sxy, 1)
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) run(ny, i + k * sxy, nx)
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) run(nz, i + j * nx, sxy)
  }
}
