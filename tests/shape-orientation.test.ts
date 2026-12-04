import { describe, it, expect, beforeAll } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import { SHAPES } from '../src/geometry/shapes'

let wasm: any
beforeAll(async () => { wasm = await initKernel() })

const build = (kind: string, size: [number, number, number]) => (SHAPES as any)[kind].build(wasm, size, {})
/** XY bounds of the horizontal slice at height z. */
function sliceBounds(m: any, z: number) {
  const cs = m.slice(z)
  const b = cs.bounds()
  return { minX: b.min[0], maxX: b.max[0], minY: b.min[1], maxY: b.max[1], area: cs.area() }
}

describe('shape orientation (what you see matches the name)', () => {
  it('wedge: right-triangle ramp, full height at −X, slope down toward +X, full depth in Y', () => {
    const m = build('wedge', [20, 10, 8])
    const bb = m.boundingBox()
    expect(bb.max[0] - bb.min[0]).toBeCloseTo(20, 4)
    expect(bb.max[1] - bb.min[1]).toBeCloseTo(10, 4)
    expect(bb.max[2] - bb.min[2]).toBeCloseTo(8, 4)
    expect(m.volume()).toBeCloseTo((20 * 10 * 8) / 2, 2)
    const s = sliceBounds(m, bb.min[2] + 7.2) // near the top: only the tall −X end remains
    expect(s.maxY - s.minY).toBeCloseTo(10, 3)
    expect(s.minX).toBeCloseTo(bb.min[0], 3)
    expect(s.maxX - s.minX).toBeLessThan(3)
  })

  it('roof: symmetric gable, ridge along Y at the X centre', () => {
    const m = build('roof', [20, 10, 8])
    const bb = m.boundingBox()
    expect(m.volume()).toBeCloseTo((20 * 10 * 8) / 2, 2)
    const s = sliceBounds(m, bb.min[2] + 7.2)
    expect(s.maxY - s.minY).toBeCloseTo(10, 3)
    expect((s.minX + s.maxX) / 2).toBeCloseTo((bb.min[0] + bb.max[0]) / 2, 3)
    expect(s.maxX - s.minX).toBeLessThan(3)
  })

  it('round roof: half cylinder lying along Y, flat side down', () => {
    const m = build('roundRoof', [20, 10, 8])
    const bb = m.boundingBox()
    expect(bb.max[2] - bb.min[2]).toBeCloseTo(8, 3)
    // half of an elliptic cylinder: π·(w/2)·h/2·d
    expect(Math.abs(m.volume() - (Math.PI * 10 * 8 * 10) / 2) / m.volume()).toBeLessThan(0.01)
    const bottom = sliceBounds(m, bb.min[2] + 0.01)
    expect(bottom.area).toBeCloseTo(200, 0) // flat 20×10 base
    const top = sliceBounds(m, bb.min[2] + 7.9)
    expect(top.maxY - top.minY).toBeCloseTo(10, 3)
    expect(top.maxX - top.minX).toBeLessThan(5)
  })

  it('paraboloid: wide flat base, rounded point at the top', () => {
    const m = build('paraboloid', [20, 20, 20])
    const bb = m.boundingBox()
    const low = sliceBounds(m, bb.min[2] + 1), high = sliceBounds(m, bb.min[2] + 19)
    expect(low.area).toBeGreaterThan(high.area * 5)
    expect(low.maxX - low.minX).toBeGreaterThan(18)
    // paraboloid volume = ½·π·r²·h
    expect(Math.abs(m.volume() - 0.5 * Math.PI * 100 * 20) / m.volume()).toBeLessThan(0.03)
  })

  it('half sphere: flat base down, dome up', () => {
    const m = build('halfSphere', [20, 20, 10])
    const bb = m.boundingBox()
    const low = sliceBounds(m, bb.min[2] + 0.1), high = sliceBounds(m, bb.min[2] + 9.5)
    expect(low.area).toBeGreaterThan(high.area * 5)
  })

  it('pyramid and cone: apex up', () => {
    for (const k of ['pyramid', 'cone']) {
      const m = build(k, [20, 20, 20])
      const bb = m.boundingBox()
      expect(sliceBounds(m, bb.min[2] + 1).area).toBeGreaterThan(sliceBounds(m, bb.min[2] + 19).area * 10)
    }
  })
})
