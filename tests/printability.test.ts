// Printability overhang-analysis tests (branch hermes/printability).
// Pure math on triangle soup: positions + vertex normals, Z up. The build plate
// is the lowest point of the part being checked (see the plateZ tests below).
import { describe, it, expect } from 'vitest'
import {
  analyzeOverhangs,
  collectFlaggedPositions,
} from '../src/geometry/printability'

const D2R = Math.PI / 180

// Build a triangle soup from [posTriple, normalTriple] pairs.
function soup(tris: { p: number[][]; n: number[] }[]) {
  const pos: number[] = []
  const nor: number[] = []
  for (const t of tris) {
    for (const v of t.p) {
      pos.push(v[0], v[1], v[2])
      nor.push(t.n[0], t.n[1], t.n[2])
    }
  }
  return { pos: new Float32Array(pos), nor: new Float32Array(nor) }
}

function unitBoxOnPlate() {
  return boxSoup(0, 1)
}

// Axis-aligned box of side `s` with its bottom face at z = zBottom. 12 triangles.
function boxSoup(zBottom: number, s: number) {
  const t = zBottom + s
  const b = [
    [0, 0, zBottom], [s, 0, zBottom], [s, s, zBottom], [0, s, zBottom], // bottom ring
    [0, 0, t], [s, 0, t], [s, s, t], [0, s, t], // top ring
  ]
  const quads: { idx: [number, number, number, number]; n: number[] }[] = [
    { idx: [0, 3, 2, 1], n: [0, 0, -1] }, // bottom
    { idx: [4, 5, 6, 7], n: [0, 0, 1] }, // top
    { idx: [0, 1, 5, 4], n: [0, -1, 0] },
    { idx: [1, 2, 6, 5], n: [1, 0, 0] },
    { idx: [2, 3, 7, 6], n: [0, 1, 0] },
    { idx: [3, 0, 4, 7], n: [-1, 0, 0] },
  ]
  const tris = []
  for (const q of quads) {
    const [a, b2, c, d] = q.idx
    tris.push({ p: [b[a], b[b2], b[c]], n: q.n })
    tris.push({ p: [b[a], b[c], b[d]], n: q.n })
  }
  return soup(tris)
}

function uvSphere(r: number, cz: number, seg = 24, rings = 16) {
  const tris: { p: number[][]; n: number[] }[] = []
  const pt = (i: number, j: number) => {
    const theta = (j / rings) * Math.PI // 0..pi from +z down
    const phi = (i / seg) * 2 * Math.PI
    const x = r * Math.sin(theta) * Math.cos(phi)
    const y = r * Math.sin(theta) * Math.sin(phi)
    const z = cz + r * Math.cos(theta)
    return [x, y, z]
  }
  const nrm = (p: number[]) => {
    const l = Math.hypot(p[0], p[1], p[2] - cz) || 1
    return [(p[0]) / l, (p[1]) / l, (p[2] - cz) / l]
  }
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < seg; i++) {
      const a = pt(i, j), b = pt(i + 1, j), c = pt(i + 1, j + 1), d = pt(i, j + 1)
      tris.push({ p: [a, b, c], n: nrm(a) })
      tris.push({ p: [a, c, d], n: nrm(a) })
    }
  }
  return soup(tris)
}

describe('analyzeOverhangs', () => {
  it('box on the plate: no overhangs (bottom face is first layer, walls vertical)', () => {
    const { pos, nor } = unitBoxOnPlate()
    const { flagged, stats } = analyzeOverhangs(pos, nor)
    expect(stats.triCount).toBe(12)
    expect(stats.flaggedTris).toBe(0)
    expect(flagged.reduce((a, b) => a + b, 0)).toBe(0)
    // bottom face excluded (on plate) => no down-facing area counts
    expect(stats.downwardArea).toBeCloseTo(0, 9)
    expect(stats.flaggedPct).toBe(0)
    expect(stats.worstTiltDeg).toBeCloseTo(0, 9)
  })

  it('flat ceiling 1mm above the plate: 100% flagged, worst tilt 90°', () => {
    const q = [
      { p: [[0, 0, 1], [1, 0, 1], [1, 1, 1]], n: [0, 0, -1] },
      { p: [[0, 0, 1], [1, 1, 1], [0, 1, 1]], n: [0, 0, -1] },
    ]
    const { pos, nor } = soup(q)
    const { flagged, stats } = analyzeOverhangs(pos, nor)
    expect(stats.downwardArea).toBeCloseTo(1, 6)
    expect(stats.flaggedArea).toBeCloseTo(1, 6)
    expect(stats.flaggedPct).toBeCloseTo(100, 6)
    expect(stats.worstTiltDeg).toBeCloseTo(90, 6)
    expect(flagged.reduce((a, b) => a + b, 0)).toBe(2)
  })

  it('threshold behaviour: 45° ramp passes at 45°, 60° ramp fails', () => {
    const c45 = Math.cos(45 * D2R), s45 = Math.sin(45 * D2R)
    const c60 = Math.cos(60 * D2R), s60 = Math.sin(60 * D2R)
    // one big triangle each, area > 0
    const t45 = soup([{ p: [[0, 0, 5], [10, 0, 5], [0, 10, 0]], n: [0, -c45, -s45] }])
    const r45 = analyzeOverhangs(t45.pos, t45.nor, { thresholdDeg: 45 })
    expect(r45.stats.flaggedTris).toBe(0) // exactly 45° is NOT an overhang at threshold 45
    expect(r45.stats.worstTiltDeg).toBeCloseTo(45, 3)

    const t60 = soup([{ p: [[0, 0, 5], [10, 0, 5], [0, 10, 0]], n: [0, -c60, -s60] }])
    const r60 = analyzeOverhangs(t60.pos, t60.nor, { thresholdDeg: 45 })
    expect(r60.stats.flaggedTris).toBe(1)
    expect(r60.stats.worstTiltDeg).toBeCloseTo(60, 3)

    // stricter threshold flags the 45° ramp too
    const r45at30 = analyzeOverhangs(t45.pos, t45.nor, { thresholdDeg: 30 })
    expect(r45at30.stats.flaggedTris).toBe(1)
  })

  it('sphere resting on the plate: bottom cap flagged, top not', () => {
    const { pos, nor } = uvSphere(10, 10)
    const { flagged, stats } = analyzeOverhangs(pos, nor)
    expect(stats.flaggedTris).toBeGreaterThan(0)
    // geometric expectation: cap below 45° latitude ≈ 29% of the down hemisphere
    expect(stats.flaggedPct).toBeGreaterThan(20)
    expect(stats.flaggedPct).toBeLessThan(40)
    // lowest ring sits 11.25 deg off the pole at 16 rings -> worst tilt ~78.75
    expect(stats.worstTiltDeg).toBeGreaterThan(70)
    const out = collectFlaggedPositions(pos, flagged)
    expect(out.length).toBe(stats.flaggedTris * 9)
  })

  it('degenerate and NaN triangles are skipped without poisoning stats', () => {
    const s = soup([
      { p: [[0, 0, 5], [0, 0, 5], [1, 0, 5]], n: [0, 0, -1] }, // zero area
      { p: [[0, 0, 5], [NaN, 0, 5], [1, 1, 5]], n: [0, 0, -1] }, // NaN
      { p: [[0, 0, 5], [1, 0, 5], [0, 1, 5]], n: [0, 0, -1] }, // real, area 0.5
    ])
    const { stats } = analyzeOverhangs(s.pos, s.nor)
    expect(stats.triCount).toBe(3)
    expect(stats.flaggedTris).toBe(1)
    expect(stats.downwardArea).toBeCloseTo(0.5, 9)
    expect(Number.isFinite(stats.flaggedPct)).toBe(true)
  })

  it('rotated box: analysis is in world space (tilted top face flags)', () => {
    // 1x1 square rotated 70° from horizontal (i.e. 20° from vertical): normal 70° below horizontal
    const a = 70 * D2R
    const n = [0, -Math.sin(a), -Math.cos(a)] // nz = -cos(70°) ≈ -0.342 → tilt 70°? no:
    // tilt = asin(-nz) = asin(cos70) = 20°. Use that: nearly-vertical wall → not flagged at 45.
    const s = soup([{ p: [[0, 0, 5], [1, 0, 5], [0, 1, 5]], n }])
    const r = analyzeOverhangs(s.pos, s.nor, { thresholdDeg: 45 })
    expect(r.stats.worstTiltDeg).toBeCloseTo(20, 3)
    expect(r.stats.flaggedTris).toBe(0)
  })
})

describe('analyzeOverhangs — build plate', () => {
  it('10 mm cube raised to z = 25: its own bottom is the plate, nothing flagged at 45°', () => {
    const { pos, nor } = boxSoup(25, 10)
    const { flagged, stats } = analyzeOverhangs(pos, nor)
    expect(stats.triCount).toBe(12)
    // Bottom face (100 mm²) is the first layer, walls are vertical, top faces up.
    expect(stats.flaggedTris).toBe(0)
    expect(stats.flaggedArea).toBeCloseTo(0, 9)
    expect(stats.downwardArea).toBeCloseTo(0, 9)
    expect(stats.flaggedPct).toBe(0)
    expect(stats.worstTiltDeg).toBeCloseTo(0, 9)
    expect(flagged.reduce((a, b) => a + b, 0)).toBe(0)
  })

  it('the same cube on the workplane behaves identically (plate follows the part)', () => {
    const up = boxSoup(25, 10)
    const down = boxSoup(0, 10)
    const raised = analyzeOverhangs(up.pos, up.nor).stats
    const seated = analyzeOverhangs(down.pos, down.nor).stats
    expect(raised.flaggedArea).toBeCloseTo(0, 9)
    expect(seated.flaggedArea).toBeCloseTo(0, 9)
    expect(raised.flaggedTris).toBe(seated.flaggedTris)
    expect(raised.downwardArea).toBeCloseTo(seated.downwardArea, 9)
  })

  it('a part below the workplane is measured against its own lowest point', () => {
    // 10 mm cube hanging under the workplane: z in [-10, 0].
    const { pos, nor } = boxSoup(-10, 10)
    const { stats } = analyzeOverhangs(pos, nor)
    expect(stats.flaggedArea).toBeCloseTo(0, 9)
    expect(stats.downwardArea).toBeCloseTo(0, 9)
  })

  it('an explicit plateZ wins, and a real ceiling above the plate still flags', () => {
    const box = boxSoup(25, 10)
    // Force the plate back to z = 0 (the old behaviour): the cube's bottom face
    // at z = 25 is then a genuine 90° overhang.
    const forced = analyzeOverhangs(box.pos, box.nor, { plateZ: 0 })
    expect(forced.stats.flaggedArea).toBeCloseTo(100, 6)
    expect(forced.stats.flaggedPct).toBeCloseTo(100, 6)
    expect(forced.stats.worstTiltDeg).toBeCloseTo(90, 6)

    // A ceiling floating above the raised cube is NOT on the plate.
    const c = 35
    const ceil = soup([
      { p: [[0, 0, c], [10, 0, c], [10, 10, c]], n: [0, 0, -1] },
      { p: [[0, 0, c], [10, 10, c], [0, 10, c]], n: [0, 0, -1] },
    ])
    const pos = new Float32Array(box.pos.length + ceil.pos.length)
    pos.set(box.pos)
    pos.set(ceil.pos, box.pos.length)
    const nor = new Float32Array(box.nor.length + ceil.nor.length)
    nor.set(box.nor)
    nor.set(ceil.nor, box.nor.length)
    const { flagged, stats } = analyzeOverhangs(pos, nor)
    expect(stats.triCount).toBe(14)
    expect(stats.downwardArea).toBeCloseTo(100, 6) // ceiling only; cube bottom is on the plate
    expect(stats.flaggedArea).toBeCloseTo(100, 6)
    expect(stats.flaggedTris).toBe(2)
    expect(flagged.reduce((a, b) => a + b, 0)).toBe(2)
  })

  it('a soup lying in one plane has no plate to sit on (falls back to z = 0)', () => {
    // Everything at z = 1: nothing extends above the lowest point, so z = 1 is
    // not treated as a build plate and the ceiling is still reported.
    const q = soup([
      { p: [[0, 0, 1], [1, 0, 1], [1, 1, 1]], n: [0, 0, -1] },
      { p: [[0, 0, 1], [1, 1, 1], [0, 1, 1]], n: [0, 0, -1] },
    ])
    const { stats } = analyzeOverhangs(q.pos, q.nor)
    expect(stats.flaggedArea).toBeCloseTo(1, 6)
  })
})