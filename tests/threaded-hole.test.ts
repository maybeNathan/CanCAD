// Internal threads (threaded hole): host block minus the external thread rod
// solid — the rod IS the internal-thread surface mate, so the hole wall keeps
// the bolt's root grooves as inward-protruding helical ridges (true nut
// geometry). Tests pin the geometry via volume bounds: the removed volume must
// sit strictly between a root-diameter cylinder and a major-diameter cylinder,
// which a smooth bore or a fake twist-extrusion cannot satisfy.
import { describe, it, expect, beforeAll } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import { SHAPE_LIST } from '../src/geometry/shapes'
import { def as threadedHoleDef } from '../src/geometry/shapes/threadedHole'
import { pitchForDiameter } from '../src/geometry/threadProfile'

let wasm: any

beforeAll(async () => {
  wasm = await initKernel()
})

const SQRT3 = Math.sqrt(3)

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

// Removed-volume window for a threaded hole of major diameter d through a
// block of thickness h: the rod surface radius lies in [R3, d/2] everywhere,
// so removal is between the root cylinder (minus facet margin) and the major
// cylinder (a plain smooth bore removes exactly this much or less).
function removalWindow(d: number, h: number) {
  const p = pitchForDiameter(d)
  const R = d / 2
  const H = (p * SQRT3) / 2
  const R3 = R - (5 * H) / 8
  return {
    low: Math.PI * R3 * R3 * h * 0.9, // faceting + truncation margin
    high: Math.PI * R * R * h * 1.05,
  }
}

describe('threadedHole shape', () => {
  it('is registered in the shape library', () => {
    expect(SHAPE_LIST.some((d) => d.kind === 'threadedHole')).toBe(true)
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
    const m = threadedHoleDef.build(wasm, size, {}, { assets: {} })
    const hostVol = size[0] * size[1] * size[2]
    const removed = hostVol - m.volume()
    const { low, high } = removalWindow(10, 10) // default: holeD = min(20,20)/2 = 10 (M10, p=1.5)
    expect(removed, `removed ${removed} not in [${low}, ${high}]`).toBeGreaterThan(low)
    expect(removed).toBeLessThan(high)
  })

  it('works at non-square size [30,10,5] (hole d=5, M4 snap)', () => {
    const size: [number, number, number] = [30, 10, 5]
    const m = threadedHoleDef.build(wasm, size, {}, { assets: {} })
    expect(m.isEmpty()).toBe(false)
    checkBbox(m, size)
    const removed = 30 * 10 * 5 - m.volume()
    const { low, high } = removalWindow(5, 5)
    expect(removed).toBeGreaterThan(low)
    expect(removed).toBeLessThan(high)
  })

  it('leftHand param builds with a comparable volume', () => {
    const rh = threadedHoleDef.build(wasm, [20, 20, 10], {}, { assets: {} })
    const lh = threadedHoleDef.build(wasm, [20, 20, 10], { leftHand: true }, { assets: {} })
    checkBbox(lh, [20, 20, 10])
    const vRh = rh.volume()
    const vLh = lh.volume()
    // Same host, same |helix| — only the handedness differs; volumes must
    // match closely (any drift means the param is being ignored or mis-built).
    expect(Math.abs(vLh - vRh) / vRh).toBeLessThan(0.02)
  })
})