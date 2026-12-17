// Sketch tool — pure drawing math (src/viewport/sketchMath.ts): plane-frame
// conversions, grid snap, prim bounding boxes, stroke finalisation — plus the
// footprint placement the tool writes when a sketch is finished / re-entered
// (finishPlacement, frameForNode in src/viewport/sketchTool.ts).
import { describe, expect, it } from 'vitest'
import {
  planeAxes,
  uvToWorld,
  worldToUV,
  snapVal,
  primsLocalBBox,
  finalizeStrokes,
} from '../src/viewport/sketchMath'
import { finishPlacement, frameForNode, frameOffset } from '../src/viewport/sketchTool'
import { DEFAULT_WORKPLANE, eulerForNormal, type WorkplaneFrame } from '../src/viewport/workplaneMath'
import { primsBBox } from '../src/geometry/sketch'
import type { SketchPrim, SketchPt, Vec3 } from '../src/model/types'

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

// ── Footprint placement (sketchTool.finishPlacement / frameForNode) ────────
// A sketch node follows the CanCAD convention: local origin = center of the
// footprint at the bottom, geometry fills size. The old convention (node
// position = workplane origin, profiles as drawn) is gone — see sketch-doc.

describe('finishPlacement', () => {
  const rectAt = (x: number, y: number, w: number, h: number): SketchPrim[] => [
    { type: 'polyline', points: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] },
  ]
  const r6 = (v: number[]): number[] => v.map((n) => +n.toFixed(6))

  it('20x10 rect with its corner at (30,40) on XY → node at [40,45,0], centered profiles, size [20,10,h]', () => {
    const placed = finishPlacement(DEFAULT_WORKPLANE, rectAt(30, 40, 20, 10), 5)!
    expect(placed.position.map((v) => +v.toFixed(6))).toEqual([40, 45, 0])
    expect(placed.size.map((v) => +v.toFixed(6))).toEqual([20, 10, 5])
    expect(placed.rotation).toEqual([0, 0, 0])
    // Profiles are centered on the node origin: bbox (-10,-5)..(10,5).
    const bb = primsBBox(placed.profiles)!
    expect(r6(bb.min)).toEqual([-10, -5])
    expect(r6(bb.max)).toEqual([10, 5])
    expect(placed.profiles[0]).toEqual({
      type: 'polyline',
      points: [[-10, -5], [10, -5], [10, 5], [-10, 5]],
    })
  })

  it('keeps every primitive (circle + rect) and centers the COMBINED footprint', () => {
    const prims: SketchPrim[] = [...rectAt(0, 0, 40, 25), { type: 'circle', cx: 60, cy: 12, r: 10 }]
    const placed = finishPlacement(DEFAULT_WORKPLANE, prims, 3)!
    // Combined bbox (0,0)..(70,25) → center (35, 12.5).
    expect(r6(placed.position)).toEqual([35, 12.5, 0])
    expect(r6(placed.size)).toEqual([70, 25, 3])
    const bb = primsBBox(placed.profiles)!
    expect(r6(bb.min)).toEqual([-35, -12.5])
    expect(r6(bb.max)).toEqual([35, 12.5])
    const circle = placed.profiles[1]
    expect(circle.type).toBe('circle')
    if (circle.type === 'circle') expect(r6([circle.cx, circle.cy, circle.r])).toEqual([25, -0.5, 10])
  })

  it('places on a vertical plane: origin offset along the plane axes, rotation from the normal', () => {
    const f = frame([10, 20, 0], [0, 1, 0], [1, 0, 0]) // +Y-normal plane, local Y = world −Z
    const placed = finishPlacement(f, rectAt(30, 40, 20, 10), 5)!
    // center (40,45) → origin + x*40 + y*45 = [10,20,0] + (40,0,0) + (0,0,−45)
    expect(r6(placed.position)).toEqual([50, 20, -45])
    expect(placed.rotation).toEqual(eulerForNormal(f.normal, f.xAxis))
    // The node frame puts the footprint center back at the node origin.
    const uv = worldToUV(frameForNode(placed.position, placed.rotation), uvToWorld(f, 40, 45))
    expect(r6(uv)).toEqual([0, 0])
  })

  it('null for an empty prim list', () => {
    expect(finishPlacement(DEFAULT_WORKPLANE, [], 5)).toBeNull()
  })

  it('a degenerate (flat) profile still gets a valid size', () => {
    const placed = finishPlacement(DEFAULT_WORKPLANE, [{ type: 'polyline', points: [[0, 0], [20, 0], [20, 0]] }], 5)!
    expect(r6(placed.size)).toEqual([20, 0.5, 5])
  })
})

describe('frameForNode', () => {
  const r6 = (v: number[]): number[] => v.map((n) => +n.toFixed(6))

  it('unrotated node: frame = the world axes at its position', () => {
    const f = frameForNode([10, 20, 30], [0, 0, 0])
    expect(r6(f.origin)).toEqual([10, 20, 30])
    expect(r6(f.xAxis)).toEqual([1, 0, 0])
    expect(r6(f.normal)).toEqual([0, 0, 1])
  })

  it('90° about Z: local X points along world +Y, normal stays +Z', () => {
    const f = frameForNode([0, 0, 0], [0, 0, 90])
    expect(r6(f.xAxis)).toEqual([0, 1, 0])
    expect(r6(f.normal)).toEqual([0, 0, 1])
    expect(r6(uvToWorld(f, 10, 0))).toEqual([0, 10, 0])
  })

  it('90° about X: local Z (the extrusion direction) points along world −Y', () => {
    const f = frameForNode([0, 0, 0], [90, 0, 0])
    expect(r6(f.normal)).toEqual([0, -1, 0])
    expect(r6(f.xAxis)).toEqual([1, 0, 0])
  })

  it('round-trips a placement made with eulerForNormal (same rotation convention)', () => {
    // A node placed on a tilted plane by the tool, then re-entered: its frame
    // must reproduce the plane it was drawn on.
    const plane = frame([5, 5, 10], [0, 1, 1], [1, 0, 0])
    const rotation = eulerForNormal(plane.normal, plane.xAxis)
    const origin: Vec3 = [5, 5, 10]
    const f = frameForNode(origin, rotation)
    for (const [u, v] of [[12, -3], [-4, 7], [0, 0]] as SketchPt[]) {
      expect(r6(uvToWorld(f, u, v))).toEqual(r6(uvToWorld(plane, u, v)))
    }
  })

  it('frameOffset: world vector from the origin to an in-plane point', () => {
    expect(r6(frameOffset(DEFAULT_WORKPLANE, [40, 45]))).toEqual([40, 45, 0])
    expect(r6(frameOffset(frame([10, 20, 0], [0, 1, 0], [1, 0, 0]), [40, 45]))).toEqual([40, 0, -45])
  })
})