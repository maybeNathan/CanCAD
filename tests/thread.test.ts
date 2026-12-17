import { describe, it, expect, beforeAll } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import {
  ISO_COARSE,
  pitchForDiameter,
  profileRadius,
  radiusAt,
  buildThreadMesh,
} from '../src/geometry/threadProfile'

const SQRT3 = Math.sqrt(3)

describe('ISO coarse thread table (ISO 261)', () => {
  it('has exact nominal diameters and pitches', () => {
    const expectPitch = (name: string, d: number, p: number) => {
      expect(ISO_COARSE[name], name).toBeDefined()
      expect(ISO_COARSE[name].d).toBe(d)
      expect(ISO_COARSE[name].pitch).toBe(p)
    }
    expectPitch('M2', 2, 0.4)
    expectPitch('M2.5', 2.5, 0.45)
    expectPitch('M3', 3, 0.5)
    expectPitch('M4', 4, 0.7)
    expectPitch('M5', 5, 0.8)
    expectPitch('M6', 6, 1.0)
    expectPitch('M8', 8, 1.25)
    expectPitch('M10', 10, 1.5)
  })

  it('pitchForDiameter snaps to the nearest standard size', () => {
    expect(pitchForDiameter(8)).toBe(1.25)
    expect(pitchForDiameter(6)).toBe(1.0)
    expect(pitchForDiameter(7.4)).toBe(1.25) // closer to M8 than M6
    expect(pitchForDiameter(2.1)).toBe(0.4)
    expect(pitchForDiameter(0.5)).toBe(0.4) // below the table: smallest entry
  })
})

describe('ISO 60-degree truncated profile', () => {
  const d = 8
  const p = 1.25
  const R = d / 2
  const H = (p * SQRT3) / 2
  const R3 = R - (5 * H) / 8 // root (minor) radius: H/8 crest + H/4 root truncations

  it('crest radius = major/2, root radius = minor/2', () => {
    expect(profileRadius(0, d, p)).toBeCloseTo(R, 10)
    expect(profileRadius(p / 2, d, p)).toBeCloseTo(R3, 10)
  })

  it('crest flat is p/8 wide, root flat is p/4 wide', () => {
    // Crest flat centered at u=0.
    for (const u of [-p / 16, -p / 32, 0, p / 32, p / 16]) {
      expect(profileRadius(u, d, p)).toBeCloseTo(R, 10)
    }
    // Just outside the crest flat the radius must drop.
    expect(profileRadius(p / 16 + 1e-6, d, p)).toBeLessThan(R)
    // Root flat centered at u=p/2, width p/4.
    for (const u of [p / 2 - p / 8, p / 2, p / 2 + p / 8]) {
      expect(profileRadius(u, d, p)).toBeCloseTo(R3, 10)
    }
    expect(profileRadius(p / 2 + p / 8 + 1e-6, d, p)).toBeGreaterThan(R3)
  })

  it('flank slope matches the 60-degree included angle (|dr/du| = sqrt(3))', () => {
    const u1 = p / 16 + p / 32
    const u2 = p / 16 + p / 16
    const dr = profileRadius(u1, d, p) - profileRadius(u2, d, p)
    expect(dr / (u2 - u1)).toBeCloseTo(SQRT3, 6)
  })

  it('min/max radius over one pitch are exactly the root/major radii', () => {
    let mn = Infinity
    let mx = -Infinity
    for (let i = 0; i < 1000; i++) {
      const r = profileRadius((i / 1000) * p, d, p)
      mn = Math.min(mn, r)
      mx = Math.max(mx, r)
    }
    expect(mn).toBeCloseTo(R3, 10)
    expect(mx).toBeCloseTo(R, 10)
  })
})

describe('helix phase', () => {
  const d = 8
  const p = 1.25
  it('right-hand: one revolution advances the phase by exactly one pitch', () => {
    const th = 0.7
    const z = 3.3
    expect(radiusAt(th, z, d, p)).toBeCloseTo(radiusAt(th + 2 * Math.PI, z + p, d, p), 10)
  })
  it('left-hand: one revolution advances the phase by minus one pitch', () => {
    const th = 0.7
    const z = 3.3
    expect(radiusAt(th, z, d, p, true)).toBeCloseTo(
      radiusAt(th + 2 * Math.PI, z - p, d, p, true),
      10,
    )
  })
})

describe('thread mesh generation', () => {
  const mesh = buildThreadMesh(8, 1.25, 12)

  it('produces vertex/triangle arrays with numProp=3', () => {
    expect(mesh.numProp).toBe(3)
    expect(mesh.vertProperties.length).toBeGreaterThan(0)
    expect(mesh.vertProperties.length % 3).toBe(0)
    expect(mesh.triVerts.length % 3).toBe(0)
    expect(mesh.triVerts.length).toBeGreaterThan(0)
  })

  it('is watertight: every directed edge exactly once, each with its reverse', () => {
    const V = mesh.vertProperties.length / 3
    const T = mesh.triVerts.length / 3
    expect(V).toBeGreaterThan(0)
    const directed = new Set<number>()
    for (let t = 0; t < T; t++) {
      const a = mesh.triVerts[3 * t]
      const b = mesh.triVerts[3 * t + 1]
      const c = mesh.triVerts[3 * t + 2]
      for (const v of [a, b, c]) {
        expect(Number.isInteger(v)).toBe(true)
        expect(v).toBeGreaterThanOrEqual(0)
        expect(v).toBeLessThan(V)
      }
      for (const [x, y] of [
        [a, b],
        [b, c],
        [c, a],
      ] as [number, number][]) {
        const key = x * V + y
        expect(directed.has(key), `duplicate directed edge ${x}->${y}`).toBe(false)
        directed.add(key)
      }
    }
    expect(directed.size).toBe(3 * T)
    // Closed orientable surface: every directed edge has its reverse present.
    for (const key of directed) {
      const x = Math.floor(key / V)
      const y = key % V
      expect(directed.has(y * V + x), `edge ${x}->${y} has no reverse`).toBe(true)
    }
  })

  it('spans z 0..len, stays within the major radius, and crests reach it', () => {
    let mnZ = Infinity
    let mxZ = -Infinity
    let maxR = 0
    let maxAbs = 0
    for (let i = 0; i < mesh.vertProperties.length; i += 3) {
      const x = mesh.vertProperties[i]
      const y = mesh.vertProperties[i + 1]
      const z = mesh.vertProperties[i + 2]
      mnZ = Math.min(mnZ, z)
      mxZ = Math.max(mxZ, z)
      maxR = Math.max(maxR, Math.hypot(x, y))
      maxAbs = Math.max(maxAbs, Math.abs(x), Math.abs(y))
    }
    expect(mnZ).toBeCloseTo(0, 10)
    expect(mxZ).toBeCloseTo(12, 10)
    expect(maxR).toBeCloseTo(4, 6) // crest flat is hit by the sampled grid
    expect(maxAbs).toBeLessThanOrEqual(4 + 1e-9)
  })
})

describe('Manifold accepts the thread mesh', () => {
  let wasm: any
  beforeAll(async () => {
    wasm = await initKernel()
  })

  it('builds a non-empty solid with sane volume and bbox', () => {
    const mesh = buildThreadMesh(8, 1.25, 12)
    const m = wasm.Manifold.ofMesh(new wasm.Mesh(mesh))
    expect(m.isEmpty()).toBe(false)
    const H = (1.25 * SQRT3) / 2
    const r3 = 4 - (5 * H) / 8
    const vol = m.volume()
    expect(vol).toBeGreaterThan(Math.PI * r3 * r3 * 12) // >= core cylinder
    expect(vol).toBeLessThan(Math.PI * 16 * 12) // < full major cylinder
    const bb = m.boundingBox()
    expect(bb.min[0]).toBeCloseTo(-4, 2)
    expect(bb.max[0]).toBeCloseTo(4, 2)
    expect(bb.min[2]).toBeCloseTo(0, 2)
    expect(bb.max[2]).toBeCloseTo(12, 2)
    m.delete()
  })
})