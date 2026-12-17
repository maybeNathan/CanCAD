import { describe, it, expect, beforeAll } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import { def as threadDef } from '../src/geometry/shapes/thread'
import {
  ISO_COARSE,
  ISO_SIZES,
  internalMinorRadius,
  isoSizeName,
  nearestIsoSize,
  pitchForDiameter,
  profileRadius,
  radiusAt,
  buildThreadMesh,
} from '../src/geometry/threadProfile'

const SQRT3 = Math.sqrt(3)

// Shared wasm kernel for the Manifold-backed describes below (initKernel is
// memoised, so this also serves the older 'Manifold accepts the thread mesh').
let wasm: any
beforeAll(async () => {
  wasm = await initKernel()
})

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

describe('minRadius clamp (internal-thread cutter)', () => {
  const d = 5
  const p = 0.8
  const R = d / 2
  const root = R - (5 * (p * SQRT3) / 2) / 8 // the bolt's own root radius
  const floor = internalMinorRadius(d, p) + 0.2

  it('is a no-op when omitted (external profile unchanged)', () => {
    for (const u of [0, p / 4, p / 2, -p / 3]) {
      expect(profileRadius(u, d, p)).toBe(profileRadius(u, d, p, undefined))
    }
    expect(root).toBeLessThan(floor) // the clamp must actually bite
  })

  it('raises the root to the floor and leaves the crest alone', () => {
    expect(profileRadius(p / 2, d, p, floor)).toBeCloseTo(floor, 10)
    expect(profileRadius(0, d, p, floor)).toBeCloseTo(R, 10)
    let mn = Infinity
    let mx = -Infinity
    for (let i = 0; i < 2000; i++) {
      const r = profileRadius((i / 2000) * 3 * p, d, p, floor)
      mn = Math.min(mn, r)
      mx = Math.max(mx, r)
    }
    expect(mn).toBeCloseTo(floor, 10)
    expect(mx).toBeCloseTo(R, 10)
  })

  it('buildThreadMesh honours it: min vertex radius is the floor', () => {
    const mesh = buildThreadMesh(d + 0.4, p, 4, { minRadius: floor })
    let mn = Infinity
    // Skip the two cap centres, which sit on the axis by design.
    const nGrid = mesh.vertProperties.length / 3 - 2
    for (let i = 0; i < nGrid * 3; i += 3) {
      mn = Math.min(mn, Math.hypot(mesh.vertProperties[i], mesh.vertProperties[i + 1]))
    }
    // Faceting pulls the sampled chords in by cos(pi/64); allow for that.
    expect(mn).toBeGreaterThan(floor * Math.cos(Math.PI / 64) - 1e-9)
  })
})

describe('size param helpers', () => {
  it('ISO_SIZES lists the table in M2..M10 order', () => {
    expect(ISO_SIZES).toEqual(['M2', 'M2.5', 'M3', 'M4', 'M5', 'M6', 'M8', 'M10'])
  })
  it('nearestIsoSize picks the closest diameter', () => {
    expect(nearestIsoSize(4)).toBe('M4')
    expect(nearestIsoSize(7.4)).toBe('M8')
    expect(nearestIsoSize(2.2)).toBe('M2')
    expect(nearestIsoSize(99)).toBe('M10')
    expect(nearestIsoSize(0.5)).toBe('M2')
  })
  it('isoSizeName validates a param value', () => {
    expect(isoSizeName('M4')).toBe('M4')
    expect(isoSizeName('M12')).toBeNull()
    expect(isoSizeName(undefined)).toBeNull()
    expect(isoSizeName(4)).toBeNull()
  })
  it('internalMinorRadius is the ISO D1/2', () => {
    expect(internalMinorRadius(5, 0.8)).toBeCloseTo((5 - 1.0825 * 0.8) / 2, 12)
    expect(internalMinorRadius(8, 1.25)).toBeCloseTo(3.32, 2)
  })
})

describe('thread shape (size param)', () => {
  const build = (size: [number, number, number], params: Record<string, any> = {}) =>
    threadDef.build(wasm, size, params)

  it('exposes the size select defaulting to M8', () => {
    const size = threadDef.params.find((p) => p.key === 'size')
    expect(size?.type).toBe('select')
    expect(size?.default).toBe('M8')
    expect(size?.options).toEqual(ISO_SIZES)
  })

  for (const nodeSize of [
    [8, 8, 20],
    [30, 10, 5],
    [2, 40, 3],
    [50, 50, 7.3],
  ] as [number, number, number][]) {
    it(`M4 rod is 4 x 4 x len for node size ${nodeSize}`, () => {
      const len = Math.max(1, nodeSize[2])
      const m = build(nodeSize, { size: 'M4' })
      expect(m.isEmpty()).toBe(false)
      const bb = m.boundingBox()
      // Never wider than the major diameter...
      expect(bb.max[0] - bb.min[0]).toBeLessThanOrEqual(4 + 1e-9)
      expect(bb.max[0] - bb.min[0]).toBeGreaterThan(4 - 0.05)
      expect(bb.max[1] - bb.min[1]).toBeLessThanOrEqual(4 + 1e-9)
      expect(bb.max[1] - bb.min[1]).toBeGreaterThan(4 - 0.05)
      expect(bb.max[2] - bb.min[2]).toBeCloseTo(len, 6)
      // X/Y are ignored: the footprint is centred on the origin, not the node size.
      expect((bb.min[0] + bb.max[0]) / 2).toBeCloseTo(0, 6)
      expect((bb.min[1] + bb.max[1]) / 2).toBeCloseTo(0, 6)
      expect(bb.min[2]).toBeCloseTo(0, 6)
      m.delete()
    })
  }

  it('the diameter and pitch follow the param, not the node', () => {
    // M2 and M10 rods on the same node: bounding diameters must match the table.
    for (const [name, d] of [['M2', 2], ['M10', 10]] as const) {
      const m = build([30, 30, 12], { size: name })
      const bb = m.boundingBox()
      expect(bb.max[0] - bb.min[0]).toBeLessThanOrEqual(d + 1e-6)
      expect(bb.max[0] - bb.min[0]).toBeGreaterThan(d - 0.05)
      const vol = m.volume()
      const p = ISO_COARSE[name].pitch
      const r3 = d / 2 - (5 * (p * SQRT3) / 2) / 8
      expect(vol).toBeGreaterThan(Math.PI * r3 * r3 * 12 * 0.9)
      m.delete()
    }
  })

  it('an old node with no size param keeps its size[0] diameter', () => {
    const legacy = build([6, 6, 15]) // saved before `size` existed: d was size[0]
    expect(legacy.isEmpty()).toBe(false)
    const bb = legacy.boundingBox()
    expect(bb.max[0] - bb.min[0]).toBeCloseTo(6, 2) // nearest ISO size to 6 = M6
    expect(bb.max[2] - bb.min[2]).toBeCloseTo(15, 6)
    legacy.delete()
  })

  it('M2 and M10 build watertight solids', () => {
    for (const name of ['M2', 'M10'] as const) {
      const m = build([8, 8, 20], { size: name })
      expect(m.isEmpty()).toBe(false)
      expect(m.status()).toBe('NoError')
      expect(m.volume()).toBeGreaterThan(0)
      m.delete()
    }
  })
})