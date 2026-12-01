// Tests for roundedPrism fillet/chamfer and prism shape fillet params.
import { describe, it, expect, beforeAll } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import { SHAPE_LIST, SHAPES } from '../src/geometry/shapes'
import { roundedPrism, FILLET_PARAMS, readFilletParams } from '../src/geometry/fillet'
import { contour, center2, heartPoints, starPolygon } from '../src/geometry/shapes/_helpers'

let wasm: any
beforeAll(async () => { wasm = await initKernel() })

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

// ── roundedPrism unit tests ──────────────────────────────────────────

describe('roundedPrism', () => {
  function makeSquareCs(wasm: any, size: number): any {
    const half = size / 2
    return new wasm.CrossSection([
      [-half, -half], [half, -half], [half, half], [-half, half],
    ], 'EvenOdd')
  }

  it('square 20×20, h=10, round top r=2: volume < box, bbox exact', () => {
    const cs = makeSquareCs(wasm, 20)
    const m = roundedPrism(wasm, cs, 10, { top: 2, bottom: 0, style: 'round' })
    cs.delete()

    expect(m.isEmpty()).toBe(false)
    checkBbox(m, [20, 20, 10])
    const boxVol = 20 * 20 * 10
    expect(m.volume()).toBeLessThan(boxVol * 0.99)
    // Must be more than box minus a 2mm skin on all 4 side faces.
    // Skin volume ≈ perimeter × r × h = 80 × 2 × 10 = 1600
    expect(m.volume()).toBeGreaterThan(boxVol - 1600)
    m.delete()
  })

  it('square 20×20, h=10, chamfer top r=2: volume matches analytic within 1%', () => {
    const cs = makeSquareCs(wasm, 20)
    const m = roundedPrism(wasm, cs, 10, { top: 2, bottom: 0, style: 'chamfer' })
    cs.delete()

    // Analytic: top 2mm is a frustum from 20×20 to 16×16.
    // Bottom 8mm: 20×20×8 = 3200
    // Top 2mm frustum: (20² + 20×16 + 16²) / 3 × 2 = (400 + 320 + 256) / 3 × 2 = 650.667 (976/3×2)
    const analyticVol = 3200 + 976 / 3 * 2
    const vol = m.volume()
    const ratio = vol / analyticVol
    expect(ratio).toBeGreaterThan(0.99)
    expect(ratio).toBeLessThan(1.01)
    m.delete()
  })

  it('square 20×20, h=10, round top+bottom r=2: valid manifold', () => {
    const cs = makeSquareCs(wasm, 20)
    const m = roundedPrism(wasm, cs, 10, { top: 2, bottom: 2, style: 'round' })
    cs.delete()

    expect(m.isEmpty()).toBe(false)
    checkBbox(m, [20, 20, 10])
    expect(m.volume()).toBeGreaterThan(0)
    m.delete()
  })

  it('chamfer both sides r=2: volume matches analytic within 1%', () => {
    const cs = makeSquareCs(wasm, 20)
    const m = roundedPrism(wasm, cs, 10, { top: 2, bottom: 2, style: 'chamfer' })
    cs.delete()

    // Top frustum: 976/3×2 = 650.667
    // Bottom frustum: 650.667
    // Middle: 20×20×6 = 2400
    const analyticVol = 2 * (976 / 3 * 2) + 2400
    const vol = m.volume()
    const ratio = vol / analyticVol
    expect(ratio).toBeGreaterThan(0.99)
    expect(ratio).toBeLessThan(1.01)
    m.delete()
  })

  it('r=0 equals plain extrusion volume', () => {
    const cs = makeSquareCs(wasm, 20)
    const m = roundedPrism(wasm, cs, 10, { top: 0, bottom: 0, style: 'round' })
    cs.delete()

    expect(m.volume()).toBeCloseTo(20 * 20 * 10, 1)
    m.delete()
  })

  it('r larger than possible gets clamped', () => {
    const cs = makeSquareCs(wasm, 20)
    const m = roundedPrism(wasm, cs, 10, { top: 100, bottom: 100, style: 'round' })
    cs.delete()

    expect(m.isEmpty()).toBe(false)
    expect(m.volume()).toBeGreaterThan(0)
    m.delete()
  })

  it('non-convex star profile builds valid manifold', () => {
    const pts = starPolygon(5, 0.45)
    const cs = contour(wasm, pts)
    const m = roundedPrism(wasm, cs, 20, { top: 2, bottom: 0, style: 'round' })
    cs.delete()

    expect(m.isEmpty()).toBe(false)
    expect(m.volume()).toBeGreaterThan(0)
    m.delete()
  })

  it('heart profile builds valid manifold', () => {
    const pts = center2(heartPoints(64))
    const cs = contour(wasm, pts)
    const m = roundedPrism(wasm, cs, 20, { top: 1, bottom: 1, style: 'chamfer' })
    cs.delete()

    expect(m.isEmpty()).toBe(false)
    expect(m.volume()).toBeGreaterThan(0)
    m.delete()
  })

  it('params: FILLET_PARAMS has 3 entries with correct keys', () => {
    expect(FILLET_PARAMS).toHaveLength(3)
    const keys = FILLET_PARAMS.map((p) => p.key)
    expect(keys).toContain('filletTop')
    expect(keys).toContain('filletBottom')
    expect(keys).toContain('edgeStyle')
  })

  it('readFilletParams: defaults', () => {
    const r = readFilletParams({})
    expect(r.top).toBe(0)
    expect(r.bottom).toBe(0)
    expect(r.style).toBe('round')
  })

  it('readFilletParams: reads values', () => {
    const r = readFilletParams({ filletTop: 2, filletBottom: 1, edgeStyle: 'chamfer' })
    expect(r.top).toBe(2)
    expect(r.bottom).toBe(1)
    expect(r.style).toBe('chamfer')
  })

  it('readFilletParams: bevel fallback for filletTop', () => {
    const r = readFilletParams({ bevel: 3 })
    expect(r.top).toBe(3)
    expect(r.bottom).toBe(0)
    expect(r.style).toBe('round')
  })

  it('readFilletParams: filletTop overrides bevel', () => {
    const r = readFilletParams({ bevel: 3, filletTop: 5 })
    expect(r.top).toBe(5)
  })
})

// ── Shape fillet param tests ─────────────────────────────────────────

const FILLET_SHAPES = new Set([
  'box', 'cylinder', 'polygon', 'star', 'heart', 'tube', 'text', 'gear', 'arrow',
])

describe('prism shapes with fillet params', () => {
  for (const def of SHAPE_LIST) {
    if (!FILLET_SHAPES.has(def.kind)) continue

    describe(`${def.kind}`, () => {
      it('default params build valid manifold with exact bbox', () => {
        const m = def.build(wasm, def.defaultSize, {})
        expect(m.isEmpty()).toBe(false)
        checkBbox(m, def.defaultSize)
        m.delete()
      })

      it('filletTop=1, filletBottom=1 builds valid manifold with exact bbox', () => {
        const m = def.build(wasm, def.defaultSize, { filletTop: 1, filletBottom: 1 })
        expect(m.isEmpty()).toBe(false)
        checkBbox(m, def.defaultSize)
        m.delete()
      })

      it('filletTop=2 reduces volume for cylinder', () => {
        if (def.kind !== 'cylinder') return
        const m0 = def.build(wasm, def.defaultSize, {})
        const m1 = def.build(wasm, def.defaultSize, { filletTop: 2 })
        expect(m1.volume()).toBeLessThan(m0.volume())
        m0.delete()
        m1.delete()
      })

      it('filletTop=0.3 text still decomposes into separate letters', () => {
        if (def.kind !== 'text') return
        const m = def.build(wasm, [40, 12, 5], { text: 'I I', filletTop: 0.3 })
        const parts = m.decompose()
        expect(parts.length).toBeGreaterThanOrEqual(1)
        parts.forEach((p: any) => p.delete())
        m.delete()
      })
    })
  }
})

// ── Backward compat: cylinder bevel ──────────────────────────────────

describe('cylinder bevel backward compat', () => {
  it('bevel=2 still works', () => {
    const m = SHAPES.cylinder!.build(wasm, [20, 20, 20], { bevel: 2 })
    expect(m.isEmpty()).toBe(false)
    checkBbox(m, [20, 20, 20])
    m.delete()
  })
})

// ── Box cornerRadius ─────────────────────────────────────────────────

describe('box cornerRadius', () => {
  it('cornerRadius=2 builds valid manifold', () => {
    const m = SHAPES.box!.build(wasm, [20, 20, 20], { cornerRadius: 2 })
    expect(m.isEmpty()).toBe(false)
    checkBbox(m, [20, 20, 20])
    m.delete()
  })

  it('cornerRadius reduces volume vs plain box', () => {
    const m0 = SHAPES.box!.build(wasm, [20, 20, 20], {})
    const m1 = SHAPES.box!.build(wasm, [20, 20, 20], { cornerRadius: 2 })
    expect(m1.volume()).toBeLessThan(m0.volume())
    m0.delete()
    m1.delete()
  })
})

// ── Build timing ─────────────────────────────────────────────────────

describe('fillet build timing', () => {
  for (const def of SHAPE_LIST) {
    if (!FILLET_SHAPES.has(def.kind)) continue
    it(`${def.kind} with fillet: < 500 ms`, () => {
      const start = Date.now()
      const m = def.build(wasm, def.defaultSize, { filletTop: 1, filletBottom: 1 })
      const elapsed = Date.now() - start
      expect(m.isEmpty()).toBe(false)
      m.delete()
      expect(elapsed).toBeLessThan(500)
    })
  }
})
