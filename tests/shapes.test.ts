import { describe, it, expect, beforeAll } from 'vitest'
import Module from 'manifold-3d'
import { initKernel, toBufferGeometry } from '../src/geometry/kernel'
import { SHAPE_LIST } from '../src/geometry/shapes'
import { def as gearDef } from '../src/geometry/shapes/gear'
import { def as icosahedronDef } from '../src/geometry/shapes/icosahedron'

let wasm: any

beforeAll(async () => {
  // initKernel detects node (typeof window === 'undefined') and loads the wasm
  // relative to the package, which works in vitest.
  wasm = await initKernel()
})

const EPS = 1e-3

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

describe('shape library', () => {
  for (const def of SHAPE_LIST) {
    describe(def.kind, () => {
      it(`default size ${def.defaultSize} has exact bbox, volume > 0, not empty`, () => {
        const m = def.build(wasm, def.defaultSize, {})
        expect(m.isEmpty()).toBe(false)
        checkBbox(m, def.defaultSize)
        expect(m.volume()).toBeGreaterThan(0)
      })

      it('size [30,10,5] has exact bbox, volume > 0', () => {
        const m = def.build(wasm, [30, 10, 5], {})
        expect(m.isEmpty()).toBe(false)
        checkBbox(m, [30, 10, 5])
        expect(m.volume()).toBeGreaterThan(0)
      })

      it('mirrorX keeps bbox', () => {
        const m = def.build(wasm, def.defaultSize, { mirrorX: true })
        checkBbox(m, def.defaultSize)
      })
    })
  }
})

describe('boolean sanity', () => {
  it('box minus cylinder has less volume than box', () => {
    const box = wasm.Manifold.cube([20, 20, 20], true).translate([0, 0, 10])
    const cyl = wasm.Manifold.cylinder(20, 5, 5, 32).translate([0, 0, 0])
    const sub = box.subtract(cyl)
    expect(sub.volume()).toBeLessThan(box.volume())
    expect(sub.volume()).toBeGreaterThan(0)
  })
})

describe('toBufferGeometry', () => {
  it('produces a position attribute with count a multiple of 3', () => {
    const box = wasm.Manifold.cube([20, 20, 20])
    const geo = toBufferGeometry(box)
    const pos = geo.getAttribute('position')
    expect(pos).toBeDefined()
    expect(pos.count % 3).toBe(0)
    expect(pos.count).toBeGreaterThan(0)
  })
})

describe('memory smoke test', () => {
  it('builds every shape 200 times without throwing', () => {
    const iterations = 200
    for (const def of SHAPE_LIST) {
      for (let i = 0; i < iterations; i++) {
        const m = def.build(wasm, def.defaultSize, {})
        expect(m.isEmpty()).toBe(false)
        m.delete()
      }
    }
  })
})

describe('gear bore', () => {
  it('gear with bore has less volume than without', () => {
    const gearNoBore = gearDef.build(wasm, [30, 30, 6], { teeth: 16, toothDepth: 0.18, bore: 0 })
    const gearWithBore = gearDef.build(wasm, [30, 30, 6], { teeth: 16, toothDepth: 0.18, bore: 0.3 })
    expect(gearWithBore.volume()).toBeLessThan(gearNoBore.volume())
    gearNoBore.delete()
    gearWithBore.delete()
  })
})

describe('icosahedron bbox', () => {
  it('bbox is exact for default size', () => {
    const size: [number, number, number] = [20, 20, 20]
    const m = icosahedronDef.build(wasm, size, {})
    checkBbox(m, size)
    m.delete()
  })
})
