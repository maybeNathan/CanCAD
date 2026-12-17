// CanCAD — wall thickness analysis tests (night 2026-12-16/17 cycle 6, test-first).
// analyzeWallThickness: inward raycast per sampled face on a world-space triangle
// soup; thickness = distance to the first surface hit; faces thinner than
// minWallMm are flagged.
import { describe, expect, it } from 'vitest'
import { analyzeWallThickness } from '../src/geometry/wallThickness'

type V3 = [number, number, number]

// Build an axis-aligned box triangle soup (12 tris, CCW-outward winding) as flat
// [x,y,z]*9 per tri, plus a matching flat normals array (all 3 verts equal).
function boxSoup(b: [number, number, number], B: V3, flip = false): { positions: Float32Array; normals: Float32Array } {
  const [x0, y0, z0] = b
  const [x1, y1, z1] = B
  const v = (i: number): V3 => {
    const xs = [x0, x1], ys = [y0, y1], zs = [z0, z1]
    return [xs[i & 1], ys[(i >> 1) & 1], zs[(i >> 2) & 1]]
  }
  // 12 triangles, each a triple of vertices, verified CCW-outward (right-hand rule).
  const idx: [number, number, number][] = [
    [1, 3, 7], [1, 7, 5], // +X
    [0, 6, 2], [0, 4, 6], // -X
    [2, 6, 7], [2, 7, 3], // +Y
    [0, 5, 4], [0, 1, 5], // -Y
    [4, 5, 7], [4, 7, 6], // +Z
    [0, 3, 1], [0, 2, 3], // -Z
  ]
  const tris: V3[][] = idx.map(([a, b, c]) => [v(a), v(b), v(c)])
  const positions = new Float32Array(tris.length * 9)
  const normals = new Float32Array(tris.length * 9)
  tris.forEach((t, i) => {
    const o = i * 9
    const pts = t
    // Geometric normal from winding.
    const e1 = [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]]
    const e2 = [pts[2][0] - pts[0][0], pts[2][1] - pts[0][1], pts[2][2] - pts[0][2]]
    let n: V3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
    const len = Math.hypot(n[0], n[1], n[2])
    n = [n[0] / len, n[1] / len, n[2] / len]
    if (flip) n = [-n[0], -n[1], -n[2]]
    for (let k = 0; k < 3; k++) {
      positions[o + k * 3] = pts[k][0]
      positions[o + k * 3 + 1] = pts[k][1]
      positions[o + k * 3 + 2] = pts[k][2]
      normals[o + k * 3] = n[0]
      normals[o + k * 3 + 1] = n[1]
      normals[o + k * 3 + 2] = n[2]
    }
  })
  return { positions, normals }
}

function concat(...soups: { positions: Float32Array; normals: Float32Array }[]) {
  const P: number[] = [], N: number[] = []
  for (const s of soups) { P.push(...Array.from(s.positions)); N.push(...Array.from(s.normals)) }
  return { positions: new Float32Array(P), normals: new Float32Array(N) }
}

describe('analyzeWallThickness', () => {
  it('flags top+bottom of a 1mm plate at minWall 1.2, not the 30mm sides', () => {
    const { positions, normals } = boxSoup([0, 0, 0], [30, 30, 1])
    const { flagged, stats } = analyzeWallThickness(positions, normals, { minWallMm: 1.2 })
    expect(stats.triCount).toBe(12)
    expect(stats.sampledTris).toBe(12)
    // 2 top + 2 bottom tris thin (1mm); 8 side tris measure 30mm.
    expect(stats.flaggedTris).toBe(4)
    expect(stats.minThicknessMm).toBeCloseTo(1, 6)
    expect(stats.flaggedArea).toBeCloseTo(2 * 900, 3) // top + bottom
    // Flagged tris are exactly the ±Z faces (normals along z).
    for (let t = 0; t < 12; t++) {
      const nz = Math.abs(normals[t * 9 + 8])
      if (flagged[t]) expect(nz).toBeCloseTo(1, 6)
      else expect(nz).toBeCloseTo(0, 6)
    }
  })

  it('solid 10mm cube: nothing thin at minWall 3, min thickness = 10', () => {
    const { positions, normals } = boxSoup([0, 0, 0], [10, 10, 10])
    const { flagged, stats } = analyzeWallThickness(positions, normals, { minWallMm: 3 })
    expect(stats.flaggedTris).toBe(0)
    expect(stats.minThicknessMm).toBeCloseTo(10, 6)
    expect(flagged.every((f) => f === 0)).toBe(true)
  })

  it('2mm-wall hollow shell: every face measures ~2mm', () => {
    // Outer 20x20x10 minus inner 16x16x6 cavity (z 2..8) => 2mm walls all round.
    // Inner box winding flipped so cavity normals point into the cavity; rays
    // then travel INTO the material and hit the outer surface at 2mm.
    const outer = boxSoup([0, 0, 0], [20, 20, 10])
    const inner = boxSoup([2, 2, 2], [18, 18, 8], true)
    const { positions, normals } = concat(outer, inner)
    const ok = analyzeWallThickness(positions, normals, { minWallMm: 1.5 })
    expect(ok.stats.flaggedTris).toBe(0)
    expect(ok.stats.minThicknessMm).toBeCloseTo(2, 6)
    const thin = analyzeWallThickness(positions, normals, { minWallMm: 2.5 })
    expect(thin.stats.flaggedTris).toBe(24) // everything is a 2mm wall
    expect(thin.stats.minThicknessMm).toBeCloseTo(2, 6)
  })

  it('skips degenerate and NaN triangles without crashing', () => {
    const { positions, normals } = boxSoup([0, 0, 0], [10, 10, 10])
    // Append a zero-area tri and a NaN tri.
    const P = new Float32Array(positions.length + 18)
    const N = new Float32Array(normals.length + 18)
    P.set(positions); N.set(normals)
    P[positions.length] = 1; P[positions.length + 1] = 1; P[positions.length + 2] = 1
    P[positions.length + 3] = 2; P[positions.length + 4] = 2; P[positions.length + 5] = 2
    P[positions.length + 6] = 3; P[positions.length + 7] = 3; P[positions.length + 8] = 3
    N.fill(0, normals.length)
    P[positions.length + 9] = NaN; P[positions.length + 10] = NaN; P[positions.length + 11] = 0
    const { stats } = analyzeWallThickness(P, N, { minWallMm: 3 })
    expect(stats.triCount).toBe(14) // raw count includes them
    expect(stats.sampledTris).toBe(12) // but they are not sampled
    expect(stats.flaggedTris).toBe(0)
    expect(Number.isFinite(stats.minThicknessMm)).toBe(true)
  })

  it('honors sampleLimit (stride sampling on dense meshes)', () => {
    const { positions, normals } = boxSoup([0, 0, 0], [10, 10, 10])
    const { stats } = analyzeWallThickness(positions, normals, { minWallMm: 3, sampleLimit: 4 })
    expect(stats.sampledTris).toBeLessThanOrEqual(4)
    expect(stats.sampledTris).toBeGreaterThan(0)
  })

  it('defaults to a 6000-face sample, not the old 1500', () => {
    // 600 stacked 30x30x1 plates = 7200 faces, every one of them a measurable
    // 1 mm wall. Sampling is strided (stride = ceil(faces / sampleLimit)), so
    // the 6000 default lands on 3600 samples where the old 1500 cap gave 1440.
    const soups = []
    for (let i = 0; i < 600; i++) soups.push(boxSoup([0, 0, i * 2], [30, 30, i * 2 + 1]))
    const { positions, normals } = concat(...soups)
    const { stats } = analyzeWallThickness(positions, normals, { minWallMm: 1.2 })
    expect(stats.triCount).toBe(7200)
    expect(stats.sampledTris).toBeGreaterThan(1500) // above the old default cap
    expect(stats.sampledTris).toBeLessThanOrEqual(6000)
    expect(stats.minThicknessMm).toBeCloseTo(1, 6)
  })
})