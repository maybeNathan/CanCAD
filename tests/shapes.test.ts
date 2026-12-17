import { describe, it, expect, beforeAll } from 'vitest'
import Module from 'manifold-3d'
import { initKernel, toBufferGeometry } from '../src/geometry/kernel'
import { SHAPE_LIST } from '../src/geometry/shapes'
import { def as gearDef } from '../src/geometry/shapes/gear'
import { def as icosahedronDef } from '../src/geometry/shapes/icosahedron'
import { def as screwDef } from '../src/geometry/shapes/screw'
import { def as nutDef } from '../src/geometry/shapes/nut'
import { def as springDef } from '../src/geometry/shapes/spring'
import { ISO_COARSE } from '../src/geometry/threadProfile'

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
      // thread builds its rod at the `size` param's ISO diameter and IGNORES
      // W/D (fitToSize would squash the rod into the node box), so its exact
      // bbox is the param's diameter in X/Y and size[2] in Z. Everything else
      // is bbox == size.
      const isThread = def.kind === 'thread'
      const params: Record<string, any> = isThread ? { size: 'M8' } : {}
      const bboxOf = (size: [number, number, number]): [number, number, number] =>
        isThread ? [ISO_COARSE.M8.d, ISO_COARSE.M8.d, Math.max(1, size[2])] : size

      it(`default size ${def.defaultSize} has exact bbox, volume > 0, not empty`, () => {
        const m = def.build(wasm, def.defaultSize, params)
        expect(m.isEmpty()).toBe(false)
        checkBbox(m, bboxOf(def.defaultSize))
        expect(m.volume()).toBeGreaterThan(0)
      })

      it('size [30,10,5] has exact bbox, volume > 0', () => {
        const m = def.build(wasm, [30, 10, 5], params)
        expect(m.isEmpty()).toBe(false)
        checkBbox(m, bboxOf([30, 10, 5]))
        expect(m.volume()).toBeGreaterThan(0)
      })

      it('mirrorX keeps bbox', () => {
        const m = def.build(wasm, def.defaultSize, { ...params, mirrorX: true })
        checkBbox(m, bboxOf(def.defaultSize))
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

// ── Maker shape specifics ───────────────────────────────────────────

describe('screw hex-head geometry', () => {
  it('thin slice near top (z ∈ [h−1,h]) is wider than slice near bottom', () => {
    const [w, d, h] = [12, 12, 30]
    const screw = screwDef.build(wasm, [w, d, h], { head: 'hex' })
    const bb = screw.boundingBox()
    const topZ = bb.max[2]
    const botZ = bb.min[2]

    // Slice near top (head region)
    const topBox = wasm.Manifold.cube([w + 2, d + 2, 1], true)
      .translate([0, 0, topZ - 0.5])
    const topSlice = screw.intersect(topBox)
    const topBB = topSlice.boundingBox()
    const topWidth = topBB.max[0] - topBB.min[0]

    // Slice near bottom (thread/rod region)
    const botBox = wasm.Manifold.cube([w + 2, d + 2, 1], true)
      .translate([0, 0, botZ + 0.5])
    const botSlice = screw.intersect(botBox)
    const botBB = botSlice.boundingBox()
    const botWidth = botBB.max[0] - botBB.min[0]

    expect(topWidth).toBeGreaterThan(botWidth)

    topSlice.delete()
    botSlice.delete()
    topBox.delete()
    botBox.delete()
    screw.delete()
  })
})

describe('screw thread volume bounds', () => {
  it('volume < solid cylinder of outer diameter and > cylinder of root diameter', () => {
    const [w, d, h] = [12, 12, 30]
    const screw = screwDef.build(wasm, [w, d, h], {})
    const vol = screw.volume()

    // Outer cylinder (full width)
    const outerR = w / 2
    const outerVol = Math.PI * outerR * outerR * h
    expect(vol).toBeLessThan(outerVol * 1.05) // small tolerance for fitToSize

    // Root diameter ≈ rodR - threadDepth*rodR = rodR*(1-threadDepth)
    // rodR = w*0.6/2 = 3.6, threadDepth = 0.12
    const rodR = w * 0.6 / 2
    const rootR = rodR * (1 - 0.12)
    const rootVol = Math.PI * rootR * rootR * h
    expect(vol).toBeGreaterThan(rootVol * 0.9) // small tolerance

    screw.delete()
  })
})

describe('screw bbox consistency across head types', () => {
  it('head "none" and "hex" both keep the exact bbox', () => {
    const [w, d, h] = [12, 12, 30]
    const noHead = screwDef.build(wasm, [w, d, h], { head: 'none' })
    const hexHead = screwDef.build(wasm, [w, d, h], { head: 'hex' })

    checkBbox(noHead, [w, d, h])
    checkBbox(hexHead, [w, d, h])

    noHead.delete()
    hexHead.delete()
  })
})

describe('nut volume', () => {
  it('nut volume < solid hex prism volume', () => {
    const [w, d, h] = [16, 16, 7]
    const nut = nutDef.build(wasm, [w, d, h], { threaded: false })
    // Solid hex prism volume ≈ (3√3/2) × (w/2)² × h
    const solidHexVol = (3 * Math.sqrt(3) / 2) * Math.pow(w / 2, 2) * h
    expect(nut.volume()).toBeLessThan(solidHexVol)
    nut.delete()
  })
})

describe('spring build timing', () => {
  it('builds in < 500 ms at default size', () => {
    const start = Date.now()
    const spring = springDef.build(wasm, [20, 20, 30], { turns: 5, wire: 0.12 })
    const elapsed = Date.now() - start
    expect(spring.isEmpty()).toBe(false)
    spring.delete()
    expect(elapsed).toBeLessThan(500)
  })
})

describe('screw build timing', () => {
  it('builds in < 500 ms at default size', () => {
    const start = Date.now()
    const screw = screwDef.build(wasm, [12, 12, 30], {})
    const elapsed = Date.now() - start
    expect(screw.isEmpty()).toBe(false)
    screw.delete()
    expect(elapsed).toBeLessThan(500)
  })
})

describe('nut build timing', () => {
  it('builds in < 500 ms at default size', () => {
    const start = Date.now()
    const nut = nutDef.build(wasm, [16, 16, 7], {})
    const elapsed = Date.now() - start
    expect(nut.isEmpty()).toBe(false)
    nut.delete()
    expect(elapsed).toBeLessThan(500)
  })
})

// ── Per-shape build timing ─────────────────────────────────────────

describe('per-shape build timing', () => {
  for (const def of SHAPE_LIST) {
    it(`${def.kind}: build time < 500 ms`, () => {
      const start = Date.now()
      const m = def.build(wasm, def.defaultSize, {})
      const elapsed = Date.now() - start
      expect(m.isEmpty()).toBe(false)
      m.delete()
      expect(elapsed).toBeLessThan(500)
    })
  }
})
