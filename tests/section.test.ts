import { describe, expect, it } from 'vitest'
import {
  planeFromAxis,
  sectionPlanes,
  createSection,
  type SectionState,
} from '../src/viewport/section'

const S = (over: Partial<SectionState> = {}): SectionState => ({
  enabled: true,
  axis: 'z',
  offset: 10,
  flip: false,
  ...over,
})

// distance from a point to the plane, same convention as THREE.Plane:
// d = normal . p + constant. Negative distance = clipped side.
const dist = (p: { normal: number[]; constant: number }, pt: number[]): number =>
  p.normal[0] * pt[0] + p.normal[1] * pt[1] + p.normal[2] * pt[2] + p.constant

describe('planeFromAxis', () => {
  it('z axis: keeps coord <= offset, clips above', () => {
    const p = planeFromAxis('z', 10, false)
    expect(p.normal).toEqual([0, 0, -1])
    expect(p.constant).toBe(10)
    // kept: below the plane
    expect(dist(p, [5, 5, 0])).toBeGreaterThan(0)
    expect(dist(p, [0, 0, 9.9])).toBeGreaterThan(0)
    // clipped: above the plane
    expect(dist(p, [0, 0, 10.1])).toBeLessThan(0)
  })

  it('x and y axes: same convention along their axis', () => {
    const px = planeFromAxis('x', 4, false)
    expect(px.normal).toEqual([-1, 0, 0])
    expect(px.constant).toBe(4)
    expect(dist(px, [3, 0, 0])).toBeGreaterThan(0)
    expect(dist(px, [5, 0, 0])).toBeLessThan(0)

    const py = planeFromAxis('y', -2, false)
    expect(py.normal).toEqual([0, -1, 0])
    expect(py.constant).toBe(-2)
    expect(dist(py, [0, -3, 0])).toBeGreaterThan(0)
    expect(dist(py, [0, 0, 0])).toBeLessThan(0)
  })

  it('flip inverts which side is clipped', () => {
    const p = planeFromAxis('z', 10, true)
    expect(p.normal).toEqual([0, 0, 1])
    expect(p.constant).toBe(-10)
    expect(dist(p, [0, 0, 10.1])).toBeGreaterThan(0) // above kept
    expect(dist(p, [0, 0, 0])).toBeLessThan(0) // below clipped
  })

  it('exact offset lies ON the plane (kept, distance 0)', () => {
    const p = planeFromAxis('z', 10, false)
    expect(dist(p, [0, 0, 10])).toBe(0)
  })

  it('negative offsets work', () => {
    const p = planeFromAxis('x', -5, false)
    // coord 0 > offset -5 => clipped (distance negative)
    expect(dist(p, [0, 0, 0])).toBeLessThan(0)
    expect(dist(p, [-6, 0, 0])).toBeGreaterThan(0)
    expect(dist(p, [-4, 0, 0])).toBeLessThan(0)
  })
})

describe('sectionPlanes', () => {
  it('disabled state produces no planes', () => {
    expect(sectionPlanes(S({ enabled: false }))).toEqual([])
  })

  it('enabled state produces exactly one plane matching planeFromAxis', () => {
    const planes = sectionPlanes(S({ axis: 'y', offset: 3, flip: true }))
    expect(planes).toHaveLength(1)
    expect(planes[0]).toEqual(planeFromAxis('y', 3, true))
  })
})

describe('createSection controller', () => {
  it('apply is called with the state planes on every change', () => {
    const applied: unknown[] = []
    const sec = createSection((planes) => applied.push(planes))
    sec.set({ enabled: true, axis: 'z', offset: 5, flip: false })
    expect(applied).toHaveLength(1)
    expect(applied[0]).toEqual(sectionPlanes({ enabled: true, axis: 'z', offset: 5, flip: false }))
    sec.set({ offset: 7 })
    expect(applied).toHaveLength(2)
    expect(applied[1]).toEqual(sectionPlanes({ enabled: true, axis: 'z', offset: 7, flip: false }))
    expect(sec.state()).toEqual({ enabled: true, axis: 'z', offset: 7, flip: false })
  })

  it('setAxis / setOffset / setFlip / setEnabled convenience setters', () => {
    let last: unknown = null
    const sec = createSection((planes) => (last = planes))
    sec.setEnabled(true)
    sec.setAxis('x')
    sec.setOffset(2)
    sec.setFlip(true)
    expect(sec.state()).toEqual({ enabled: true, axis: 'x', offset: 2, flip: true })
    expect(last).toEqual(sectionPlanes({ enabled: true, axis: 'x', offset: 2, flip: true }))
    sec.setEnabled(false)
    expect(last).toEqual([])
  })

  it('no-op set with identical state does not re-apply', () => {
    let calls = 0
    const sec = createSection(() => calls++)
    sec.set({ enabled: true, axis: 'z', offset: 1, flip: false })
    sec.set({ enabled: true, axis: 'z', offset: 1, flip: false })
    expect(calls).toBe(1)
  })
})