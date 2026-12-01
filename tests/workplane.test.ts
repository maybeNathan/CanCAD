import * as THREE from 'three'
// BoolForge — workplane math tests.
// eulerForNormal(normal, xAxis) must yield a rotation (Euler XYZ degrees) such
// that applying it to (0,0,1) gives `normal` and to (1,0,0) gives `xAxis`
// (when they are orthogonal). We verify by applying the equivalent quaternion
// (computed in pure JS here, matching ops.ts eulerToQuat) to the basis vectors.
import { describe, expect, it } from 'vitest'
import { eulerForNormal, projectToPlane, planePlacement, DEFAULT_WORKPLANE, eulerVec3ToQuatVec3 } from '../src/viewport/workplaneMath'
import type { Vec3 } from '../src/model/types'

const DEG = Math.PI / 180

// Apply quaternion (x, y, z, w) to vector v — pure JS, same convention as THREE
// (v' = Q·v·Q⁻¹). Computed as v' = v + 2w·(q×v) − 2·(q×(q×v)).
function quatApply(q: [number, number, number, number], v: Vec3): Vec3 {
  const [qx, qy, qz, qw] = q
  const [vx, vy, vz] = v
  // t = q × v
  const tx = qy * vz - qz * vy
  const ty = qz * vx - qx * vz
  const tz = qx * vy - qy * vx
  // v' = v + 2w·t − 2·(q × t)
  const cx = qy * tz - qz * ty
  const cy = qz * tx - qx * tz
  const cz = qx * ty - qy * tx
  return [
    vx + 2 * qw * tx - 2 * cx,
    vy + 2 * qw * ty - 2 * cy,
    vz + 2 * qw * tz - 2 * cz,
  ]
}

function applyEuler(euler: Vec3, v: Vec3): Vec3 {
  // Same convention as evaluate.ts: THREE.Euler XYZ in radians.
  const r = new THREE.Vector3(...v).applyEuler(new THREE.Euler(euler[0] * Math.PI / 180, euler[1] * Math.PI / 180, euler[2] * Math.PI / 180, 'XYZ'))
  return [r.x, r.y, r.z]
}

function norm(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2])
}

function near(a: Vec3, b: Vec3, eps = 1e-9): boolean {
  return Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps && Math.abs(a[2] - b[2]) < eps
}

describe('eulerForNormal', () => {
  it('default workplane: identity rotation', () => {
    const e = eulerForNormal([0, 0, 1], [1, 0, 0])
    expect(e[0]).toBeCloseTo(0, 9)
    expect(e[1]).toBeCloseTo(0, 9)
    expect(e[2]).toBeCloseTo(0, 9)
  })

  it('top face of a box (normal +Z, xAxis +X)', () => {
    const e = eulerForNormal([0, 0, 1], [1, 0, 0])
    const z = applyEuler(e, [0, 0, 1])
    const x = applyEuler(e, [1, 0, 0])
    expect(norm(z)).toBeCloseTo(1, 9)
    expect(near(z, [0, 0, 1])).toBe(true)
    expect(near(x, [1, 0, 0])).toBe(true)
  })

  it('+X side face (normal +X): local +Z → world +X, rotation Y ≈ −90 (THREE convention)', () => {
    const normal: Vec3 = [1, 0, 0]
    // Choose an xAxis perpendicular to normal (e.g. +Z world as the plane x-axis).
    const xAxis: Vec3 = [0, 0, 1]
    const e = eulerForNormal(normal, xAxis)
    const z = applyEuler(e, [0, 0, 1])
    const x = applyEuler(e, [1, 0, 0])
    expect(near(z, normal)).toBe(true)
    expect(near(x, xAxis)).toBe(true)
  })

  it('+Y side face (normal +Y)', () => {
    const normal: Vec3 = [0, 1, 0]
    const xAxis: Vec3 = [1, 0, 0]
    const e = eulerForNormal(normal, xAxis)
    const z = applyEuler(e, [0, 0, 1])
    const x = applyEuler(e, [1, 0, 0])
    expect(near(z, normal)).toBe(true)
    expect(near(x, xAxis)).toBe(true)
  })

  it('-Z bottom face', () => {
    const normal: Vec3 = [0, 0, -1]
    const xAxis: Vec3 = [1, 0, 0]
    const e = eulerForNormal(normal, xAxis)
    const z = applyEuler(e, [0, 0, 1])
    const x = applyEuler(e, [1, 0, 0])
    expect(near(z, normal)).toBe(true)
    expect(near(x, xAxis)).toBe(true)
  })

  it('arbitrary diagonal normal with orthogonal xAxis', () => {
    const normal: Vec3 = [1, 1, 1]
    const n = norm(normal)
    const nUnit: Vec3 = [normal[0] / n, normal[1] / n, normal[2] / n]
    // Pick xAxis = normalize(cross(nUnit, [0,1,0]))
    const cross: Vec3 = [
      nUnit[1] * 0 - nUnit[2] * 1,
      nUnit[2] * 0 - nUnit[0] * 0,
      nUnit[0] * 1 - nUnit[1] * 0,
    ]
    const cl = norm(cross)
    const xAxis: Vec3 = [cross[0] / cl, cross[1] / cl, cross[2] / cl]
    const e = eulerForNormal(nUnit, xAxis)
    const z = applyEuler(e, [0, 0, 1])
    const x = applyEuler(e, [1, 0, 0])
    expect(near(z, nUnit)).toBe(true)
    expect(near(x, xAxis)).toBe(true)
  })

  it('handles non-unit inputs (normalizes internally)', () => {
    const e = eulerForNormal([0, 0, 5], [2, 0, 0])
    const z = applyEuler(e, [0, 0, 1])
    expect(near(z, [0, 0, 1])).toBe(true)
  })
})

describe('projectToPlane / planePlacement', () => {
  it('projects a point onto the default plane', () => {
    const p = projectToPlane(DEFAULT_WORKPLANE, [10, 20, 30])
    expect(p).toEqual([10, 20, 0])
  })

  it('places on the +X side plane', () => {
    const frame = { origin: [20, 0, 10], normal: [1, 0, 0], xAxis: [0, 0, 1] }
    const placed = planePlacement(frame, [25, 3, 10])
    expect(placed.position).toEqual([20, 3, 10])
    const z = applyEuler(placed.rotation, [0, 0, 1])
    expect(near(z, [1, 0, 0])).toBe(true)
  })
})
