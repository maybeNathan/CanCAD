// Organic join (smooth union) for groups. A group with `blend: { radius }` fuses its solid children
// with a rounded fillet of ~radius wherever they meet, instead of the hard seam of a plain union.
//
// How (voxel SDF, same machinery as shell.ts — works for any solid incl. imported STLs):
//   1. One grid over all parts (h ≈ radius/5, ≤ BLEND_VOXEL_BUDGET voxels).
//   2. Per part: Z-ray parity inside test → signed distance (+ inside, − outside) from two exact EDTs.
//   3. Polynomial smooth max of the part fields: smax(a,b) = max(a,b) + max(k−|a−b|, 0)²/(4k).
//      It only differs from the plain max where two parts are within k of each other — the joint.
//   4. The FILLET = level set of the smooth field, kept only where it adds material
//      (smooth − plain > eps). The caller unions it onto the exact parts, so every surface away from
//      a joint stays exactly as modelled; only the joint itself is voxel-approximate.
import { voxelizeZParity, distanceToOutside, smoothField, sampleTrilinear, type ShellGrid } from './shell'

export const BLEND_VOXEL_BUDGET = 3_000_000
export const BLEND_MAX_PARTS = 16
export const BLEND_K_PER_RADIUS = 1.7

export interface BlendSpec {
  radius: number
}

export interface PartMesh {
  positions: Float32Array // xyz
  tris: Uint32Array
}

/** Polynomial smooth maximum (inside-positive distance convention). */
export function smoothMax(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0)
  return Math.max(a, b) + (h * h) / (4 * k)
}

/** Grid covering all parts, padded by the radius; h coarsened to the voxel budget. */
export function blendGrid(parts: PartMesh[], radius: number, budget = BLEND_VOXEL_BUDGET): ShellGrid | null {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (const p of parts) {
    for (let i = 0; i < p.positions.length; i += 3) {
      for (let a = 0; a < 3; a++) {
        lo[a] = Math.min(lo[a], p.positions[i + a])
        hi[a] = Math.max(hi[a], p.positions[i + a])
      }
    }
  }
  if (!isFinite(lo[0])) return null
  let h = radius / 14 // radius here is the blend width k (≈1.42 × the user's radius)
  const pad = (hh: number) => radius + 3 * hh
  const dims = (hh: number) => [0, 1, 2].map((a) => Math.ceil((hi[a] - lo[a] + 2 * pad(hh)) / hh))
  while (dims(h).reduce((p, q) => p * q, 1) > budget) h *= 1.15
  const [nx, ny, nz] = dims(h)
  const P = pad(h)
  return { nx, ny, nz, h, origin: [lo[0] - P, lo[1] - P, lo[2] - P] }
}

/** Signed distance per voxel centre: + inside (to the surface), − outside. */
export function signedDistance(part: PartMesh, grid: ShellGrid): Float32Array {
  const inside = voxelizeZParity(part.positions, part.tris, 3, grid)
  const din = distanceToOutside(inside, grid)
  const outside = new Uint8Array(inside.length)
  for (let i = 0; i < inside.length; i++) outside[i] = inside[i] ? 0 : 1
  const dout = distanceToOutside(outside, grid)
  const far = 1e6
  const sd = new Float32Array(inside.length)
  for (let i = 0; i < inside.length; i++) {
    if (inside[i]) sd[i] = din[i] >= 1e19 ? far : din[i]
    else sd[i] = dout[i] >= 1e19 ? -far : -dout[i]
  }
  return sd
}

/**
 * The extra fillet material that turns the plain union of `parts` into an organic (smooth) union
 * with blend radius `radius`. Returns null when nothing is added (fewer than 2 parts, parts too far
 * apart, degenerate input). Never throws for valid meshes.
 */
export function blendFillet(wasm: any, parts: PartMesh[], radius: number): any | null {
  if (parts.length < 2 || !(radius > 0)) return null
  const use = parts.slice(0, BLEND_MAX_PARTS)
  const grid = blendGrid(use, BLEND_K_PER_RADIUS * radius)
  if (!grid) return null
  // Polynomial smooth-max width. 1.42× the requested radius makes the (sunk, smoothed) fillet match
  // the volume of a true round of that radius (calibrated on a cylinder-on-plate joint, r = 2–5 mm).
  const k = BLEND_K_PER_RADIUS * radius
  const n = grid.nx * grid.ny * grid.nz
  let smooth: Float32Array | null = null
  let plain: Float32Array | null = null
  for (const p of use) {
    const sd = signedDistance(p, grid)
    if (!smooth || !plain) {
      smooth = sd
      plain = Float32Array.from(sd)
      continue
    }
    for (let i = 0; i < n; i++) {
      smooth[i] = smoothMax(smooth[i], sd[i], k)
      if (sd[i] > plain[i]) plain[i] = sd[i]
    }
  }
  if (!smooth || !plain) return null
  // keep only where the blend adds material; elsewhere "outside" (the exact parts cover the rest)
  // Sink the fillet slightly (bias) so where it meets an existing face tangentially it tucks UNDER
  // the exact face instead of riding a voxel-rough hair above it: the visible seam is then the
  // crisp exact face meeting the concave middle of the fillet. Smoothing the combined field before
  // the cut-off keeps the fillet surface itself free of voxel stair-steps.
  const bias = 1.0 * grid.h
  smoothField(smooth, grid, 2)
  smoothField(plain, grid, 2)
  const eps = 0.02 * k
  const field = new Float32Array(n)
  let any = false
  for (let i = 0; i < n; i++) {
    if (smooth[i] - plain[i] > eps) {
      field[i] = smooth[i] - bias
      if (field[i] > 0 && plain[i] <= 0) any = true
    } else field[i] = -grid.h
  }
  if (!any) return null
  const bounds = {
    min: [...grid.origin],
    max: [grid.origin[0] + grid.nx * grid.h, grid.origin[1] + grid.ny * grid.h, grid.origin[2] + grid.nz * grid.h],
  }
  const fillet = wasm.Manifold.levelSet((q: number[]) => sampleTrilinear(field, grid, q[0], q[1], q[2]), bounds, grid.h, 0)
  if (fillet.isEmpty()) {
    fillet.delete()
    return null
  }
  return fillet
}

/** Mesh of a manifold as tightly packed xyz + triangle indices. */
export function toPartMesh(m: any): PartMesh {
  const mesh = m.getMesh()
  const np = mesh.numProp
  const positions = new Float32Array((mesh.vertProperties.length / np) * 3)
  for (let v = 0; v < positions.length / 3; v++) for (let a = 0; a < 3; a++) positions[3 * v + a] = mesh.vertProperties[np * v + a]
  return { positions, tris: Uint32Array.from(mesh.triVerts) }
}
