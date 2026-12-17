// Sketch tool — pure drawing math (src/viewport/sketchMath.ts): plane-frame
// conversions, grid snap, prim bounding boxes, stroke finalisation.
import { describe, expect, it } from 'vitest'
import {
  planeAxes,
  uvToWorld,
  worldToUV,
  snapVal,
  primsLocalBBox,
  finalizeStrokes,
} from '../src/viewport/sketchMath'
import { DEFAULT_WORKPLANE, type WorkplaneFrame } from '../src/viewport/workplaneMath'
import type { SketchPrim, SketchPt } from '../src/model/types'

const frame = (origin: number[], normal: number[], xAxis: number[]): WorkplaneFrame => ({
  origin: origin as WorkplaneFrame['origin'],
  normal: normal as WorkplaneFrame['normal'],
  xAxis: xAxis as WorkplaneFrame['xAxis'],
})

describe('planeAxes', () => {
  it('default plane: X=(1,0,0), Y=(0,1,0), origin at 0', () => {
    const { x, y, origin } = planeAxes(DEFAULT_WORKPLANE)
    expect(x.toArray().map((v) => +v.toFixed(6))).toEqual([1, 0, 0])
    expect(y.toArray().map((v) => +v.toFixed(6))).toEqual([0, 1, 0])
    expect(origin.toArray()).toEqual([0, 0, 0])
  })

  it('xAxis parallel to normal falls back to a perpendicular (no NaN)', () => {
    const { x, y } = planeAxes(frame([0, 0, 0], [0, 0, 1], [0, 0, 5]))
    expect(Number.isFinite(x.x + x.y + x.z + y.x + y.y + y.z)).toBe(true)
    expect(Math.abs(x.z)).toBeLessThan(1e-9) // fallback X must be in-plane
  })

  it('axes are orthonormal for a tilted normal', () => {
    const { x, y } = planeAxes(frame([1, 2, 3], [0, 1, 1], [1, 0, 0]))
    expect(+x.length().toFixed(9)).toBe(1)
    expect(+y.length().toFixed(9)).toBe(1)
    expect(Math.abs(x.dot(y))).toBeLessThan(1e-9)
  })
})

describe('uvToWorld / worldToUV', () => {
  it('default plane round-trips (u,v) ↔ (x,y,0)', () => {
    const w = uvToWorld(DEFAULT_WORKPLANE, 3, 7)
    expect(w.map((v) => +v.toFixed(6))).toEqual([3, 7, 0])
    const uv = worldToUV(DEFAULT_WORKPLANE, w)
    expect(uv.map((v) => +v.toFixed(6))).toEqual([3, 7])
  })

  it('offset plane: coordinates are relative to the plane origin', () => {
    const f = frame([10, 20, 0], [0, 0, 1], [1, 0, 0])
    expect(uvToWorld(f, 5, 5).map((v) => +v.toFixed(6))).toEqual([15, 25, 0])
    expect(worldToUV(f, [15, 25, 0]).map((v) => +v.toFixed(6))).toEqual([5, 5])
  })

  it('vertical plane (front face, normal +Y): local Y maps to world −Z', () => {
    const f = frame([0, 0, 0], [0, 1, 0], [1, 0, 0])
    const w = uvToWorld(f, 2, 3)
    expect(w.map((v) => +v.toFixed(6))).toEqual([2, 0, -3])
    expect(worldToUV(f, w).map((v) => +v.toFixed(6))).toEqual([2, 3])
  })

  it('points off the plane project orthogonally (uv ignores the normal offset)', () => {
    const f = frame([0, 0, 5], [0, 0, 1], [1, 0, 0])
    // World point 10mm above the plane still maps to the same (u, v).
    expect(worldToUV(f, [4, 6, 15]).map((v) => +v.toFixed(6))).toEqual([4, 6])
  })
})

describe('snapVal', () => {
  it('snaps to the grid step', () => {
    expect(snapVal(3.2, 5, true)).toBe(5)
    expect(snapVal(2.4, 5, true)).toBe(0)
    expect(snapVal(-3, 5, true)).toBe(-5)
    expect(snapVal(7.5, 5, true)).toBe(10)
  })

  it('is a no-op when disabled or step is invalid', () => {
    expect(snapVal(3.2, 5, false)).toBe(3.2)
    expect(snapVal(3.2, 0, true)).toBe(3.2)
    expect(snapVal(3.2, -1, true)).toBe(3.2)
  })
})

describe('primsLocalBBox', () => {
  const rect: SketchPrim = { type: 'polyline', points: [[0, 0], [40, 0], [40, 25], [0, 25]] }
  const circle: SketchPrim = { type: 'circle', cx: 60, cy: 12, r: 10 }

  it('combines polyline points and circle centre±r into one box', () => {
    const bb = primsLocalBBox([rect, circle])
    expect(bb).not.toBeNull()
    // rect spans (0,0)-(40,25); circle spans (50,2)-(70,22) → union (0,0)-(70,25)
    expect(bb!.min.map((v) => +v.toFixed(6))).toEqual([0, 0])
    expect(bb!.max.map((v) => +v.toFixed(6))).toEqual([70, 25])
  })

  it('null for an empty prim list', () => {
    expect(primsLocalBBox([])).toBeNull()
  })
})

describe('finalizeStrokes', () => {
  it('closes an in-progress polyline with >=3 points', () => {
    const cur: SketchPt[] = [[0, 0], [10, 0], [10, 10]]
    const out = finalizeStrokes([], cur)
    expect(out).toHaveLength(1)
    const prim = out[0]
    expect(prim.type).toBe('polyline')
    // Closed ring: first point not repeated at the end, 3 distinct points.
    if (prim.type === 'polyline') {
      expect(prim.points).toHaveLength(3)
      expect(prim.points[0]).toEqual([0, 0])
    }
  })

  it('drops a 1- or 2-point in-progress polyline', () => {
    expect(finalizeStrokes([], [[0, 0]])).toHaveLength(0)
    expect(finalizeStrokes([], [[0, 0], [5, 5]])).toHaveLength(0)
    // ...but keeps committed prims alongside.
    const circle: SketchPrim = { type: 'circle', cx: 0, cy: 0, r: 3 }
    expect(finalizeStrokes([circle], [[0, 0], [5, 5]])).toEqual([circle])
  })

  it('passes committed prims through unchanged', () => {
    const committed: SketchPrim[] = [
      { type: 'polyline', points: [[0, 0], [1, 0], [1, 1], [0, 1]] },
      { type: 'circle', cx: 5, cy: 5, r: 2 },
    ]
    expect(finalizeStrokes(committed, [])).toEqual(committed)
  })
})