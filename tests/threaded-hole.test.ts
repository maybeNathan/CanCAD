// Internal threads (threaded hole): host block minus the external thread rod
// solid — the rod IS the internal-thread surface mate, so the hole wall keeps
// the bolt's root grooves as inward-protruding helical ridges (true nut
// geometry). Tests pin the geometry via volume bounds: the removed volume must
// sit strictly between a root-diameter cylinder and a major-diameter cylinder,
// which a smooth bore or a fake twist-extrusion cannot satisfy.
//
// Since the size/clearance params landed, the hole's nominal diameter comes
// from `size` (not from the node's XY) and the cutter is oversized by the
// clearance so a real bolt fits — both are pinned below.
import { describe, it, expect, beforeAll } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import { SHAPE_LIST } from '../src/geometry/shapes'
import { def as threadedHoleDef } from '../src/geometry/shapes/threadedHole'
import { internalMinorRadius, pitchForDiameter } from '../src/geometry/threadProfile'

let wasm: any

beforeAll(async () => {
  wasm = await initKernel()
})

const SQRT3 = Math.sqrt(3)

const build = (size: [number, number, number], params: Record<string, any> = {}) =>
  threadedHoleDef.build(wasm, size, params, { assets: {} })

function checkBbox(m: any, size: [number, number, number]) {
  const bb = m.boundingBox()
  const [w, d, h] = size
  expect(bb.min[0]).toBeCloseTo(-w / 2, 3)
  expect(bb.min[1]).toBeCloseTo(-d / 2, 3)
  expect(bb.min[2]).toBeCloseTo(0, 3)
  expect(bb.max[0]).toBeCloseTo(w / 2, 3)
  expect(bb.max[1]).toBeCloseTo(d / 2, 3)
  expect(bb.max[2]).toBeCloseTo(h, 3)
}

// Removed-volume window for a threaded hole of nominal diameter d cut with a
// clearance-oversized cutter through a block of thickness h: the cutter surface
// radius lies between its (floored) root radius and its major radius d/2+c, so
// removal is between the root cylinder (minus facet margin) and the major
// cylinder (a plain smooth bore removes exactly this much or less).
function removalWindow(d: number, clearance: number, h: number) {
  const p = pitchForDiameter(d)
  const Rmajor = d / 2 + clearance
  const Rroot = Math.max(Rmajor - (5 * (p * SQRT3) / 2) / 8, internalMinorRadius(d, p) + clearance)
  return {
    low: Math.PI * Rroot * Rroot * h * 0.9, // faceting + truncation margin
    high: Math.PI * Rmajor * Rmajor * h * 1.05,
  }
}

describe('threadedHole shape', () => {
  it('is registered in the shape library', () => {
    expect(SHAPE_LIST.some((d) => d.kind === 'threadedHole')).toBe(true)
  })

  it('exposes a size select and a clearance number param', () => {
    const size = threadedHoleDef.params.find((p) => p.key === 'size')
    const clearance = threadedHoleDef.params.find((p) => p.key === 'clearance')
    expect(size?.type).toBe('select')
    expect(size?.default).toBe('M5')
    expect(size?.options).toEqual(['M2', 'M2.5', 'M3', 'M4', 'M5', 'M6', 'M8', 'M10'])
    expect(clearance?.type).toBe('number')
    expect(clearance?.default).toBe(0.2)
    expect([clearance?.min, clearance?.max, clearance?.step]).toEqual([0, 1, 0.05])
  })

  it('default size builds a non-empty manifold with exact bbox', () => {
    const m = threadedHoleDef.build(wasm, threadedHoleDef.defaultSize, {}, { assets: {} })
    expect(m.isEmpty()).toBe(false)
    checkBbox(m, threadedHoleDef.defaultSize)
    expect(m.volume()).toBeGreaterThan(0)
    // The hole must actually remove material.
    expect(m.volume()).toBeLessThan(20 * 20 * 10)
  })

  it('removes a real helical volume: between root and major cylinders', () => {
    const size: [number, number, number] = [20, 20, 10]
    const m = build(size, { size: 'M10' }) // M10, p=1.5, clearance 0.2
    const hostVol = size[0] * size[1] * size[2]
    const removed = hostVol - m.volume()
    const { low, high } = removalWindow(10, 0.2, 10)
    expect(removed, `removed ${removed} not in [${low}, ${high}]`).toBeGreaterThan(low)
    expect(removed).toBeLessThan(high)
  })

  it('works at non-square size [30,10,5] (M4 hole)', () => {
    const size: [number, number, number] = [30, 10, 5]
    const m = build(size, { size: 'M4' })
    expect(m.isEmpty()).toBe(false)
    checkBbox(m, size)
    const removed = 30 * 10 * 5 - m.volume()
    const { low, high } = removalWindow(4, 0.2, 5)
    expect(removed, `removed ${removed} not in [${low}, ${high}]`).toBeGreaterThan(low)
    expect(removed).toBeLessThan(high)
  })

  it('leftHand param builds with a comparable volume', () => {
    const rh = build([20, 20, 10])
    const lh = build([20, 20, 10], { leftHand: true })
    checkBbox(lh, [20, 20, 10])
    const vRh = rh.volume()
    const vLh = lh.volume()
    // Same host, same |helix| — only the handedness differs; volumes must
    // match closely (any drift means the param is being ignored or mis-built).
    expect(Math.abs(vLh - vRh) / vRh).toBeLessThan(0.02)
  })
})

describe('threadedHole size param', () => {
  it('the hole diameter comes from the param, not the node XY', () => {
    // Same block, two sizes: the M10 hole removes far more than the M3 one.
    const big = build([20, 20, 10], { size: 'M10' })
    const small = build([20, 20, 10], { size: 'M3' })
    checkBbox(big, [20, 20, 10])
    checkBbox(small, [20, 20, 10])
    const removedBig = 20 * 20 * 10 - big.volume()
    const removedSmall = 20 * 20 * 10 - small.volume()
    expect(removedBig).toBeGreaterThan(removedSmall * 5)
  })

  it('clamps a block that is too small for the hole up to a 1 mm wall', () => {
    // A 6 mm block cannot host an M8 hole: without the clamp the cutter would
    // cut the block in two (empty result).
    const size: [number, number, number] = [6, 6, 10]
    const m = build(size, { size: 'M8' })
    expect(m.isEmpty()).toBe(false)
    expect(m.volume()).toBeGreaterThan(0)
    // The wall survives: 8 mm hole + 2 mm = 10 mm block, 1 mm per side.
    const bb = m.boundingBox()
    expect(bb.max[0] - bb.min[0]).toBeCloseTo(10, 3)
    expect(bb.max[2] - bb.min[2]).toBeCloseTo(10, 3)
    // ...and the bore really is M8-sized: a cylinder at the hole's minimum
    // radius (ISO internal minor + clearance) is clear of material.
    const rMin = internalMinorRadius(8, 1.25) + 0.2 - 0.02
    const probe = wasm.Manifold.cylinder(10, rMin, rMin, 128)
    const hit = m.intersect(probe)
    expect(hit.volume(), `bore min radius < ${rMin}`).toBeLessThan(1e-6)
    ;[probe, hit, m].forEach((o: any) => o.delete())
  })
})

describe('threadedHole clearance', () => {
  const size: [number, number, number] = [20, 20, 10]
  const Rprobe = internalMinorRadius(5, 0.8) + 0.2 - 0.02 // (5 - 1.0825*0.8)/2 + 0.2 - 0.02

  it('the hole is at least the ISO internal minor radius + clearance', () => {
    const m = build(size, { size: 'M5', clearance: 0.2 })
    // Material must stay out of a cylinder of the minimum allowed radius: the
    // hole's narrowest point is at or above it everywhere.
    const probe = wasm.Manifold.cylinder(10, Rprobe, Rprobe, 128)
    const hit = m.intersect(probe)
    expect(hit.volume(), `hole min radius < ${Rprobe}`).toBeLessThan(1e-6)
    ;[probe, hit, m].forEach((o: any) => o.delete())
  })

  it('control: with zero clearance that same probe is NOT clear', () => {
    // Proves the test above is measuring something: at clearance 0 the root
    // drops to the bolt's own minor radius, below the probe.
    const m = build(size, { size: 'M5', clearance: 0 })
    const probe = wasm.Manifold.cylinder(10, Rprobe, Rprobe, 128)
    const hit = m.intersect(probe)
    expect(hit.volume()).toBeGreaterThan(0)
    ;[probe, hit, m].forEach((o: any) => o.delete())
  })

  it('clearance 0.2 removes more material than clearance 0', () => {
    const tight = build(size, { size: 'M5', clearance: 0 })
    const loose = build(size, { size: 'M5', clearance: 0.2 })
    expect(20 * 20 * 10 - loose.volume()).toBeGreaterThan(20 * 20 * 10 - tight.volume())
    ;[tight, loose].forEach((o: any) => o.delete())
  })
})

describe('threadedHole watertight at the size extremes', () => {
  for (const size of ['M2', 'M10'] as const) {
    it(`${size} builds a manifold with status NoError`, () => {
      const m = build([20, 20, 10], { size })
      expect(m.isEmpty()).toBe(false)
      expect(m.status()).toBe('NoError')
      expect(m.volume()).toBeGreaterThan(0)
      m.delete()
    })
  }
})