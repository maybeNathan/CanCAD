// Unit tests for the pure resize math in src/viewport/handles.ts.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { cornerResizePosition, edgeResizeSize, snapValue } from '../src/viewport/handles'

const DEG2RAD = Math.PI / 180

describe('cornerResizePosition', () => {
  // World corner of a box = center + R·localCorner, where localCorner = ±size/2.
  const worldCorner = (center: THREE.Vector3, q: THREE.Quaternion, local: [number, number]) =>
    center.clone().add(new THREE.Vector3(local[0], local[1], 0).applyQuaternion(q))

  it('keeps the opposite corner fixed (unrotated)', () => {
    // Box 20×16 centered at origin; drag the +x,+y corner (10,8) to (25,13).
    const r = cornerResizePosition([-10, -8], [10, 8], [25, 13], [10, 8])
    expect(r.size).toEqual([35, 21])
    expect(r.pos).toEqual([7.5, 2.5]) // midpoint of fixed (-10,-8) and new (25,13)
    const q = new THREE.Quaternion()
    const c = new THREE.Vector3(r.pos[0], r.pos[1], 0)
    const fixed = worldCorner(c, q, [-r.size[0] / 2, -r.size[1] / 2])
    expect(fixed.x).toBeCloseTo(-10, 9)
    expect(fixed.y).toBeCloseTo(-8, 9)
  })

  it('keeps the opposite corner fixed for a node rotated 90° about Z', () => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 90 * DEG2RAD, 'XYZ'))
    const base = new THREE.Vector3(5, 7, 0)
    const before = worldCorner(base, q, [-10, -8])
    const r = cornerResizePosition([-10, -8], [10, 8], [25, 13], [10, 8])
    const newCenter = base.clone().add(new THREE.Vector3(r.pos[0], r.pos[1], 0).applyQuaternion(q))
    const after = worldCorner(newCenter, q, [-r.size[0] / 2, -r.size[1] / 2])
    expect(after.x).toBeCloseTo(before.x, 9)
    expect(after.y).toBeCloseTo(before.y, 9)
  })

  it('clamps to the minimum size', () => {
    const r = cornerResizePosition([-10, -8], [10, 8], [-9.99, -7.99], [10, 8])
    expect(r.size[0]).toBe(0.1)
    expect(r.size[1]).toBe(0.1)
  })

  it('handles drags that cross the fixed point (sizes stay positive)', () => {
    const r = cornerResizePosition([-10, -8], [10, 8], [-20, -16], [10, 8])
    expect(r.size[0]).toBeCloseTo(10, 6)
    expect(r.size[1]).toBeCloseTo(8, 6)
    expect(r.pos).toEqual([-15, -12])
  })
})

describe('edgeResizeSize', () => {
  it('resizes only the targeted axis and shifts the center correctly', () => {
    // Box 20×16 centered at origin; the −y edge midpoint is (0,−8). Drag it to (0,−12).
    // The fixed opposite edge is at y = +8, so new D = |−12 − 8| = 20.
    const r = edgeResizeSize(1, [0, 8], [0, -8], [0, -12], [10, 8])
    expect(r.size[0]).toBe(20) // W untouched
    expect(r.size[1]).toBeCloseTo(20, 6)
    // Center shifts by newSize/2 − half0 = 10 − 8 = +2 along y.
    expect(r.centerShift).toEqual([0, 2])
  })

  it('clamps to the 0.1 mm minimum', () => {
    const r = edgeResizeSize(0, [10, 0], [-10, 0], [9.96, 0], [10, 8])
    expect(r.size[0]).toBe(0.1) // |9.96 − 10| = 0.04 < 0.1
    expect(r.size[1]).toBe(16)
  })
})

describe('snapValue', () => {
  it('snaps to the grid when enabled', () => {
    expect(snapValue(10.4, 1, true)).toBe(10)
    expect(snapValue(10.6, 1, true)).toBe(11)
    expect(snapValue(10.4, 5, true)).toBe(10)
  })
  it('returns the raw value when snapping is disabled', () => {
    expect(snapValue(10.4, 1, false)).toBe(10.4)
    expect(snapValue(10.4, 0, true)).toBe(10.4)
  })
})

import { groupResizeFactor, type GroupBox } from '../src/viewport/handles'

describe('groupResizeFactor', () => {
  const box: GroupBox = { min: [0, 0, 0], max: [20, 10, 5] } // W=20 D=10 H=5

  it('scales X & Y about the opposite corner (gc11 → pivot at min corner)', () => {
    const r = groupResizeFactor('gc11', box, { x: 30, y: 15, z: 0 }, 0, false)
    expect(r.factor).toEqual([1.5, 1.5, 1])
    expect(r.pivot).toEqual([0, 0, 0])
  })

  it('pivots at the opposite corner for gc00 (max corner fixed)', () => {
    const r = groupResizeFactor('gc00', box, { x: -10, y: -5, z: 0 }, 0, false)
    expect(r.factor).toEqual([1.5, 1.5, 1])
    expect(r.pivot).toEqual([20, 10, 0])
  })

  it('height handle scales Z about the base center', () => {
    const r = groupResizeFactor('gh', box, { x: 10, y: 5, z: 10 }, 0, false)
    expect(r.factor).toEqual([1, 1, 2])
    expect(r.pivot).toEqual([10, 5, 0])
  })

  it('snaps sizes to the grid step', () => {
    // Drag gc11 to (30.4, 10.3): raw W=30.4 → snap 30, D=10.3 → snap 10.
    const r = groupResizeFactor('gc11', box, { x: 30.4, y: 10.3, z: 0 }, 1, false)
    expect(r.factor[0]).toBeCloseTo(30 / 20, 9)
    expect(r.factor[1]).toBeCloseTo(10 / 10, 9)
  })

  it('Shift makes the corner scale uniform across X, Y and Z', () => {
    const r = groupResizeFactor('gc10', box, { x: 40, y: 20, z: 0 }, 0, true)
    // gc10 drags the +X corner → pivot at opposite corner (0, 10).
    // fx = |40−0|/20 = 2, fy = |20−10|/10 = 1 → uniform f = 1.5.
    expect(r.factor).toEqual([1.5, 1.5, 1.5])
    expect(r.pivot).toEqual([0, 10, 0])
  })

  it('height uniform applies the Z factor to all axes', () => {
    const r = groupResizeFactor('gh', box, { x: 0, y: 0, z: 7.5 }, 0, true)
    expect(r.factor).toEqual([1.5, 1.5, 1.5])
  })
})
