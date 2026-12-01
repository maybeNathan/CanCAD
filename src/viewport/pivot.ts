// BoolForge viewport — center-pivot rotation math (pure, unit-tested).
//
// A node's local origin sits at the center of its bbox footprint at its base
// (z = 0). Rotating the node about that origin swings the body off the workplane
// for X/Y rotations. Tinkercad rotates about the bounding-box CENTER, so when
// the rotation changes we compensate the position so the world-space center
// of the local bbox (local point [0, 0, h/2]) stays fixed:
//
//   worldCenter = pos + R · c        (c = [0, 0, h/2] local)
//   pos'        = worldCenter − R' · c
//
// For Z rotation the center lies on the axis, so the result equals the input.
import * as THREE from 'three'
import type { Transform, Vec3 } from '../model/types'

const DEG2RAD = Math.PI / 180

function quatFromDeg(deg: Vec3): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(
    new THREE.Euler(deg[0] * DEG2RAD, deg[1] * DEG2RAD, deg[2] * DEG2RAD, 'XYZ'),
  )
}

function roundVec(v: Vec3): Vec3 {
  return [Math.round(v[0] * 1e6) / 1e6, Math.round(v[1] * 1e6) / 1e6, Math.round(v[2] * 1e6) / 1e6]
}

/**
 * Apply `newRotationDeg` to `transform` while keeping the world-space bounding-box
 * center fixed. `size` is the node's [w, d, h]; the center is the local point
 * [0, 0, h/2]. Returns the compensated transform (new rotation + adjusted position).
 */
export function rotateAboutCenter(
  transform: Transform,
  size: Vec3,
  newRotationDeg: Vec3,
): Transform {
  const oldQ = quatFromDeg(transform.rotation)
  const newQ = quatFromDeg(newRotationDeg)
  const c = new THREE.Vector3(0, 0, size[2] / 2)
  const worldCenter = new THREE.Vector3(
    transform.position[0],
    transform.position[1],
    transform.position[2],
  ).add(c.clone().applyQuaternion(oldQ))
  const newPos = worldCenter.sub(c.clone().applyQuaternion(newQ))
  return {
    position: roundVec([newPos.x, newPos.y, newPos.z]),
    rotation: roundVec([...newRotationDeg]),
  }
}
