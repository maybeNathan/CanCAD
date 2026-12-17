// CanCAD — Sketch mode: pure profile logic + extrusion tests.
import { beforeAll, describe, expect, it } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import {
  CIRCLE_SEGMENTS,
  circleRing,
  classifyRings,
  closeRing,
  pointInPolygon,
  primsBBox,
  primsCenter,
  primsToRings,
  profileFromPrims,
  rectRing,
  recenterPrims,
  ringArea,
  scalePrims,
  sketchExtrudeHeight,
  sketchFitScale,
  sketchPrimsToManifoldSized,
  sketchRingsToManifold,
  translatePrims,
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
describe('footprint helpers (node origin = footprint center at the bottom)', () => {
  const rectAt = (x: number, y: number, w: number, h: number): SketchPrim[] => [
    { type: 'polyline', points: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] },
  ]
  const bboxOf = (prims: SketchPrim[]) => {
    const bb = primsBBox(prims)!
    return [bb.min[0], bb.min[1], bb.max[0], bb.max[1]].map((v) => +v.toFixed(6))
  }

  it('primsBBox / primsCenter span polylines and circle extents', () => {
    const prims = [...rectAt(0, 0, 40, 25), { type: 'circle', cx: 60, cy: 12, r: 10 }]
    expect(bboxOf(prims)).toEqual([0, 0, 70, 25])
    expect(primsCenter(prims)!.map((v) => +v.toFixed(6))).toEqual([35, 12.5])
    expect(primsBBox([])).toBeNull()
    expect(primsCenter([])).toBeNull()
  })

  it('recenterPrims puts the footprint center on (0,0) and reports what it moved', () => {
    const rec = recenterPrims(rectAt(30, 40, 20, 10))!
    expect(rec.center).toEqual([40, 45])
    expect(bboxOf(rec.prims)).toEqual([-10, -5, 10, 5])
    // The input is untouched (pure).
    expect(bboxOf(rectAt(30, 40, 20, 10))).toEqual([30, 40, 50, 50])
    expect(recenterPrims([])).toBeNull()
  })

  it('translatePrims moves circles and polylines', () => {
    const moved = translatePrims([{ type: 'circle', cx: 1, cy: 2, r: 3 }, ...rectAt(0, 0, 4, 4)], 10, -5)
    expect(moved[0]).toEqual({ type: 'circle', cx: 11, cy: -3, r: 3 })
    expect(bboxOf(moved.slice(1))).toEqual([10, -5, 14, -1])
  })

  it('scalePrims scales about a center; a non-uniform circle becomes a ring', () => {
    const prims = [...rectAt(-10, -5, 20, 10), { type: 'circle', cx: 0, cy: 0, r: 5 }]
    const same = scalePrims(prims, 1, 1, [0, 0])
    expect(same).toBe(prims) // identity: the very same (unchanged) primitives
    const wide = scalePrims(prims, 2, 1, [0, 0])
    expect(bboxOf(wide.slice(0, 1))).toEqual([-20, -5, 20, 5])
    const uni = scalePrims(prims, 2, 2, [0, 0])
    expect(uni[1]).toEqual({ type: 'circle', cx: 0, cy: 0, r: 10 })
    const stretch = scalePrims(prims, 2, 1, [0, 0])
    expect(stretch[1].type).toBe('polyline') // an ellipse is not a circle primitive
  })

  it('sketchExtrudeHeight prefers size[2], falls back to the spec height', () => {
    expect(sketchExtrudeHeight([20, 10, 7], 5)).toBe(7)
    expect(sketchExtrudeHeight([20, 10, 0], 5)).toBe(5)
    expect(sketchExtrudeHeight(undefined, 5)).toBe(5)
    expect(sketchExtrudeHeight([20, 10, 3], 0)).toBe(3)
  })

  it('sketchFitScale maps the profile bbox onto W/D and never divides by zero', () => {
    expect(sketchFitScale(rectAt(0, 0, 20, 10), [40, 5, 5])).toEqual({ sx: 2, sy: 0.5 })
    expect(sketchFitScale(rectAt(0, 0, 20, 10), [20, 10, 5])).toEqual({ sx: 1, sy: 1 })
    expect(sketchFitScale(rectAt(0, 0, 20, 10), [0, 10, 5])).toEqual({ sx: 1, sy: 1 })
    expect(sketchFitScale([], [10, 10, 5])).toEqual({ sx: 1, sy: 1 })
    // A profile with no X extent (a vertical line) has nothing to scale in X.
    const flat: SketchPrim[] = [{ type: 'polyline', points: [[0, 0], [0, 5], [0, 5]] }]
    expect(sketchFitScale(flat, [10, 10, 5])).toEqual({ sx: 1, sy: 2 })
  })

  it('sketchPrimsToManifoldSized: as-drawn size is untouched, W/D scale about the bbox center', () => {
    const meshBox = (m: any) => {
      const mesh = m.getMesh()
      let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
      for (let i = 0; i < mesh.numVert; i++) {
        const o = i * mesh.numProp
        const x = mesh.vertProperties[o], y = mesh.vertProperties[o + 1], z = mesh.vertProperties[o + 2]
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
        if (z < minZ) minZ = z
        if (z > maxZ) maxZ = z
      }
      return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }
    }
    const prims = rectAt(30, 40, 20, 10)
    // size == profile bbox (an old / freshly finished doc): geometry exactly as drawn.
    const same = sketchPrimsToManifoldSized(wasm, prims, 5, [20, 10, 5])
    expect(meshBox(same).min.map((v) => +v.toFixed(3))).toEqual([30, 40, 0])
    expect(Math.abs(same.volume() - 1000)).toBeLessThan(10)
    same.delete()
    // W doubled: 40 wide, still centered on the profile bbox center (40, 45).
    const wide = sketchPrimsToManifoldSized(wasm, prims, 5, [40, 10, 5])
    const wb = meshBox(wide)
    expect(wb.min[0]).toBeCloseTo(20, 3)
    expect(wb.max[0]).toBeCloseTo(60, 3)
    expect(wb.min[1]).toBeCloseTo(40, 3)
    expect(Math.abs(wide.volume() - 2000) / 2000).toBeLessThan(0.01)
    wide.delete()
    // H comes from size[2].
    const tall = sketchPrimsToManifoldSized(wasm, prims, 5, [20, 10, 12])
    expect(meshBox(tall).max[2]).toBeCloseTo(12, 6)
    tall.delete()
    // No profiles / no height → empty, no crash.
    expect(sketchPrimsToManifoldSized(wasm, [], 5, [10, 10, 5]).volume()).toBe(0)
    expect(sketchPrimsToManifoldSized(wasm, prims, 0, [20, 10, 0]).volume()).toBe(0)
  })
})
