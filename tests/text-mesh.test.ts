import { describe, it, expect, beforeAll } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import { def as textDef } from '../src/geometry/shapes/text'
import { def as meshDef, assetNaturalSize } from '../src/geometry/shapes/mesh'
import type { MeshAsset } from '../src/model/types'

let wasm: any

beforeAll(async () => {
  wasm = await initKernel()
})

describe('text shape', () => {
  it("'AB' builds non-empty with exact bbox", () => {
    const size: [number, number, number] = [40, 12, 5]
    const m = textDef.build(wasm, size, { text: 'AB', font: 'helvetiker_bold' })
    expect(m.isEmpty()).toBe(false)
    expect(m.volume()).toBeGreaterThan(0)
    const bb = m.boundingBox()
    expect(bb.min[0]).toBeCloseTo(-20, 3)
    expect(bb.max[0]).toBeCloseTo(20, 3)
    expect(bb.min[1]).toBeCloseTo(-6, 3)
    expect(bb.max[1]).toBeCloseTo(6, 3)
    expect(bb.min[2]).toBeCloseTo(0, 3)
    expect(bb.max[2]).toBeCloseTo(5, 3)
  })

  it("'O' has a hole: volume well below its bbox-filled extrusion", () => {
    const size: [number, number, number] = [40, 40, 5]
    const m = textDef.build(wasm, size, { text: 'O', font: 'helvetiker_bold' })
    expect(m.isEmpty()).toBe(false)
    const bb = m.boundingBox()
    const filled = (bb.max[0] - bb.min[0]) * (bb.max[1] - bb.min[1]) * (bb.max[2] - bb.min[2])
    const vol = m.volume()
    expect(vol).toBeGreaterThan(0)
    // A bold 'O' is mostly its hole; the ring is well under 60% of the filled box.
    expect(vol).toBeLessThan(filled * 0.6)
  })

  it("empty text renders nothing (a stretched placeholder used to show a solid slab)", () => {
    const m = textDef.build(wasm, [40, 12, 5], { text: '' })
    expect(m.isEmpty()).toBe(true)
  })
  it("missing text param falls back to the default 'TEXT'", () => {
    const m = textDef.build(wasm, [40, 12, 5], {})
    expect(m.decompose().length).toBe(4)
  })
})

describe('mesh shape', () => {
  // Unit cube: 8 verts, 12 tris (all outward-facing).
  const cubeAsset: MeshAsset = {
    name: 'cube',
    positions: [
      0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0,
      0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1,
    ],
    indices: [
      0, 3, 1, 1, 3, 2, // bottom (−Z)
      4, 5, 6, 4, 6, 7, // top (+Z)
      0, 1, 5, 0, 5, 4, // front (−Y)
      1, 2, 6, 1, 6, 5, // right (+X)
      2, 3, 7, 2, 7, 6, // back (+Y)
      3, 0, 4, 3, 4, 7, // left (−X)
    ],
  }

  it('assetNaturalSize returns bbox extents', () => {
    expect(assetNaturalSize(cubeAsset)).toEqual([1, 1, 1])
  })

  it('cube asset builds with volume ≈ cube', () => {
    const size: [number, number, number] = [10, 10, 10]
    const m = meshDef.build(wasm, size, { assetId: 'cube' }, { assets: { cube: cubeAsset } })
    expect(m.isEmpty()).toBe(false)
    const vol = m.volume()
    expect(vol).toBeGreaterThan(999)
    expect(vol).toBeLessThan(1001)
    const bb = m.boundingBox()
    expect(bb.min[0]).toBeCloseTo(-5, 3)
    expect(bb.max[0]).toBeCloseTo(5, 3)
    expect(bb.min[2]).toBeCloseTo(0, 3)
    expect(bb.max[2]).toBeCloseTo(10, 3)
  })

  it('missing asset falls back to a placeholder cube', () => {
    const m = meshDef.build(wasm, [10, 10, 10], { assetId: 'nope' }, { assets: {} })
    expect(m.isEmpty()).toBe(false)
    expect(m.volume()).toBeCloseTo(1000, 0)
  })
})
