// BoolForge viewport — pure workplane math (node-testable; THREE math only, no rendering).
// A workplane is stored as { origin, normal, xAxis } in the viewport (not the
// doc). New shapes are placed ON the plane with their local +Z aligned with
// the plane normal and local +X aligned with the plane's xAxis.
// The y-axis is derived as cross(normal, xAxis), so the shape's local frame
// is right-handed (X × Y = Z).

import * as THREE from 'three'
import type { Vec3 } from '../model/types'

const DEG2RAD = Math.PI / 180
const RAD2DEG = 180 / Math.PI

export interface WorkplaneFrame {
  origin: Vec3
  normal: Vec3
  xAxis: Vec3
}

/**
 * Rotation (Euler XYZ, degrees — the same convention evaluate.ts uses via THREE.Euler)
 * that maps local (0,0,1) → normal and local (1,0,0) → xAxis. xAxis is first made
 * orthogonal to the normal; the local Y axis is normal × xAxis (right-handed).
 */
export function eulerForNormal(normal: Vec3, xAxis: Vec3): Vec3 {
  const n = new THREE.Vector3(...normal)
  if (n.lengthSq() < 1e-24) return [0, 0, 0]
  n.normalize()
  const x = new THREE.Vector3(...xAxis)
  x.addScaledVector(n, -x.dot(n))
  if (x.lengthSq() < 1e-24) {
    // xAxis parallel to the normal: pick any perpendicular.
    x.set(1, 0, 0).addScaledVector(n, -n.x)
    if (x.lengthSq() < 1e-12) x.set(0, 1, 0).addScaledVector(n, -n.y)
  }
  x.normalize()
  const y = new THREE.Vector3().crossVectors(n, x)
  const e = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, n), 'XYZ')
  const deg = (r: number) => Math.round((r * RAD2DEG) * 1e9) / 1e9 + 0 // +0 drops -0
  return [deg(e.x), deg(e.y), deg(e.z)]
}

/**
 * Point on the plane closest to `p` (orthogonal projection).
 */
export function projectToPlane(plane: WorkplaneFrame, p: Vec3): Vec3 {
  const d = (p[0] - plane.origin[0]) * plane.normal[0] + (p[1] - plane.origin[1]) * plane.normal[1] + (p[2] - plane.origin[2]) * plane.normal[2]
  return [
    p[0] - d * plane.normal[0],
    p[1] - d * plane.normal[1],
    p[2] - d * plane.normal[2],
  ]
}

/**
 * Placement of a new shape on `plane` for the world point `p`:
 * its local origin (base center) sits at the projected point, with local +Z
 * along the plane normal and local +X along the plane xAxis.
 */
export function planePlacement(plane: WorkplaneFrame, p: Vec3): { position: Vec3; rotation: Vec3 } {
  return { position: projectToPlane(plane, p), rotation: eulerForNormal(plane.normal, plane.xAxis) }
}

/** The default workplane: XY plane at z = 0. */
export const DEFAULT_WORKPLANE: WorkplaneFrame = {
  origin: [0, 0, 0],
  normal: [0, 0, 1],
  xAxis: [1, 0, 0],
}

/**
 * Euler XYZ (degrees) → quaternion [x, y, z, w] using the same convention as
 * THREE.Quaternion.setFromEuler(e, 'XYZ') (i.e. Q = Qx · Qy · Qz, applied as
 * v' = Q·v·Q⁻¹). Matches ops.ts eulerToQuat exactly.
 */
export function eulerVec3ToQuatVec3(euler: Vec3): [number, number, number, number] {
  const cx = Math.cos(euler[0] * DEG2RAD / 2)
  const sx = Math.sin(euler[0] * DEG2RAD / 2)
  const cy = Math.cos(euler[1] * DEG2RAD / 2)
  const sy = Math.sin(euler[1] * DEG2RAD / 2)
  const cz = Math.cos(euler[2] * DEG2RAD / 2)
  const sz = Math.sin(euler[2] * DEG2RAD / 2)
  return [
    sx * cy * cz - cx * sy * sz,
    cx * sy * cz + sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz,
  ]
}
