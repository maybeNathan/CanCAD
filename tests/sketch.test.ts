// CanCAD — Sketch mode: pure profile logic + extrusion tests.
import { beforeAll, describe, expect, it } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import {
  CIRCLE_SEGMENTS,
  circleRing,
  classifyRings,
  closeRing,
  pointInPolygon,
  primsToRings,
  profileFromPrims,
  rectRing,
  ringArea,
  sketchRingsToManifold,
  type SketchPrim,
  type SketchRing,
} from '../src/geometry/sketch'

let wasm: any

beforeAll(async () => {
  wasm = await initKernel()
})

describe('ring helpers', () => {
  it('closeRing drops duplicates and wrap-around point', () => {
    const ring = closeRing([
      [0, 0],
      [20, 0],
      [20, 10],
      [0, 10],
      [0, 0],
    ] as SketchRing)
    expect(ring).toHaveLength(4)
  })

  it('closeRing returns null for < 3 distinct points (a line has no area)', () => {
    expect(closeRing([[0, 0], [5, 0]])).toBeNull()
    expect(closeRing([[0, 0], [0, 0]])).toBeNull()
  })

  it('rectRing 20x10 has area 200', () => {
    expect(ringArea(rectRing(0, 0, 20, 10))).toBeCloseTo(200, 9)
  })

  it('circleRing with 64 segments is within 0.2% of true circle area', () => {
    const area = ringArea(circleRing(0, 0, 5))
    expect(Math.abs(area - Math.PI * 25) / (Math.PI * 25)).toBeLessThan(0.002)
    expect(circleRing(0, 0, 5)).toHaveLength(CIRCLE_SEGMENTS)
  })
})

describe('primsToRings', () => {
  it('turns a circle primitive into a 64-gon ring', () => {
    const rings = primsToRings([{ type: 'circle', cx: 3, cy: 4, r: 2 }])
    expect(rings).toHaveLength(1)
    expect(rings[0]).toHaveLength(CIRCLE_SEGMENTS)
    expect(ringArea(rings[0])).toBeCloseTo(Math.PI * 4, 1)
  })

  it('drops zero-radius circles and open polylines', () => {
    const prims: SketchPrim[] = [
      { type: 'circle', cx: 0, cy: 0, r: 0 },
      { type: 'polyline', points: [[0, 0], [1, 1]] },
    ]
    expect(primsToRings(prims)).toHaveLength(0)
    expect(profileFromPrims(prims).rings).toHaveLength(0)
  })
})

describe('pointInPolygon + classifyRings', () => {
  const rect = rectRing(0, 0, 20, 10)
  const inner = circleRing(10, 5, 3)
  const outer = rectRing(30, 0, 10, 10)

  it('pointInPolygon: inside and outside', () => {
    expect(pointInPolygon([10, 5], rect)).toBe(true)
    expect(pointInPolygon([25, 5], rect)).toBe(false)
    expect(pointInPolygon([-1, 5], rect)).toBe(false)
  })

  it('classifyRings: ring inside rect is a hole, disjoint ring is not', () => {
    const classified = classifyRings([rect, inner, outer])
    expect(classified[0].isHole).toBe(false)
    expect(classified[1].isHole).toBe(true)
    expect(classified[2].isHole).toBe(false)
  })
})

describe('sketchRingsToManifold volumes', () => {
  it('20x10 rectangle extruded 5 mm → 1000 mm³ ±1%', () => {
    const m = sketchRingsToManifold(wasm, [rectRing(0, 0, 20, 10)], 5)
    expect(m.volume()).toBeGreaterThan(990)
    expect(m.volume()).toBeLessThan(1010)
    m.delete()
  })

  it('circle r=5 extruded 2 mm → ~157.08 mm³ ±2%', () => {
    const m = sketchRingsToManifold(wasm, [circleRing(0, 0, 5)], 2)
    const v = m.volume()
    expect(Math.abs(v - Math.PI * 25 * 2) / (Math.PI * 25 * 2)).toBeLessThan(0.02)
    m.delete()
  })

  it('rectangle with circular hole → 1000 − 141.37 = 858.63 mm³ ±2%', () => {
    const m = sketchRingsToManifold(wasm, [rectRing(0, 0, 20, 10), circleRing(10, 5, 3)], 5)
    const expected = 20 * 10 * 5 - Math.PI * 9 * 5
    const v = m.volume()
    expect(Math.abs(v - expected) / expected).toBeLessThan(0.02)
    m.delete()
  })

  it('coordinates are kept as drawn (no recentering)', () => {
    // Rectangle drawn at x=100..120, y=50..60 → mesh verts must stay there.
    const m = sketchRingsToManifold(wasm, [rectRing(100, 50, 20, 10)], 5)
    const mesh = m.getMesh()
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity
    for (let i = 0; i < mesh.numVert; i++) {
      const o = i * mesh.numProp
      const x = mesh.vertProperties[o]
      const y = mesh.vertProperties[o + 1]
      const z = mesh.vertProperties[o + 2]
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
    }
    expect(minX).toBeCloseTo(100, 3)
    expect(minY).toBeCloseTo(50, 3)
    expect(maxX).toBeCloseTo(120, 3)
    expect(maxY).toBeCloseTo(60, 3)
    expect(minZ).toBeCloseTo(0, 6)
    expect(maxZ).toBeCloseTo(5, 6)
    m.delete()
  })

  it('empty ring list → empty manifold, no crash', () => {
    const m = sketchRingsToManifold(wasm, [], 5)
    expect(m.volume()).toBe(0)
    m.delete()
  })
})