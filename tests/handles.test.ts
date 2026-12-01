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
