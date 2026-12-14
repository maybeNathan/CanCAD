// CanCAD viewport — pure sketch-drawing math (node-testable; THREE math only,
// no rendering, no store). Converts between workplane-plane 2D coordinates
// (mm — the sketch node's local frame, kept exactly as drawn) and world 3D,
// snaps to the grid, and collects captured strokes into SketchPrims.

import * as THREE from 'three'
import { circleRing, closeRing } from '../geometry/sketch'
import type { SketchPrim, SketchPt, Vec3 } from '../model/types'
import type { WorkplaneFrame } from './workplaneMath'

export { circleRing }

/** Orthonormal in-plane axes for a workplane frame: local X along `xAxis`
 *  (re-orthogonalised against the normal), local Y = normal × X, origin at
 *  the plane origin. Same convention as eulerForNormal / gridQuaternion. */
export function planeAxes(frame: WorkplaneFrame): { x: THREE.Vector3; y: THREE.Vector3; origin: THREE.Vector3 } {
  const n = new THREE.Vector3(frame.normal[0], frame.normal[1], frame.normal[2])
  if (n.lengthSq() < 1e-24) n.set(0, 0, 1)
  n.normalize()
  const x = new THREE.Vector3(frame.xAxis[0], frame.xAxis[1], frame.xAxis[2])
  x.addScaledVector(n, -x.dot(n))
  if (x.lengthSq() < 1e-20) {
    // xAxis parallel (or nearly) to the normal: pick any perpendicular.
    x.set(1, 0, 0).addScaledVector(n, -new THREE.Vector3(1, 0, 0).dot(n))
    if (x.lengthSq() < 1e-20) x.set(0, 1, 0).addScaledVector(n, -new THREE.Vector3(0, 1, 0).dot(n))
  }
  x.normalize()
  const y = new THREE.Vector3().crossVectors(n, x).normalize()
  return { x, y, origin: new THREE.Vector3(frame.origin[0], frame.origin[1], frame.origin[2]) }
}

/** Plane-local (u, v) mm → world Vec3 (point on the plane). */
export function uvToWorld(frame: WorkplaneFrame, u: number, v: number): Vec3 {
  const { x, y, origin } = planeAxes(frame)
  const p = origin.clone().addScaledVector(x, u).addScaledVector(y, v)
  return [p.x, p.y, p.z]
}

/** World Vec3 → plane-local (u, v) mm (orthogonal projection onto the axes). */
export function worldToUV(frame: WorkplaneFrame, p: Vec3): SketchPt {
  const { x, y, origin } = planeAxes(frame)
  const d = new THREE.Vector3(p[0] - origin.x, p[1] - origin.y, p[2] - origin.z)
  return [d.dot(x), d.dot(y)]
}

/** Snap one coordinate to the grid (no-op when snapping is off or step ≤ 0). */
export function snapVal(v: number, step: number, enabled: boolean): number {
  if (!enabled || !(step > 0)) return v
  return Math.round(v / step) * step
}

/** Combined 2D bounding box of sketch prims in the plane frame (circles use
 *  their exact centre±r box). Null for an empty prim list. */
export function primsLocalBBox(prims: SketchPrim[]): { min: SketchPt; max: SketchPt } | null {
  let minU = Infinity
  let minV = Infinity
  let maxU = -Infinity
  let maxV = -Infinity
  let any = false
  for (const prim of prims) {
    any = true
    if (prim.type === 'circle') {
      minU = Math.min(minU, prim.cx - prim.r)
      maxU = Math.max(maxU, prim.cx + prim.r)
      minV = Math.min(minV, prim.cy - prim.r)
      maxV = Math.max(maxV, prim.cy + prim.r)
    } else {
      for (const pt of prim.points) {
        minU = Math.min(minU, pt[0])
        maxU = Math.max(maxU, pt[0])
        minV = Math.min(minV, pt[1])
        maxV = Math.max(maxV, pt[1])
      }
    }
  }
  return any ? { min: [minU, minV], max: [maxU, maxV] } : null
}

/** Finalise captured strokes into the prim list stored in the doc: an
 *  in-progress polyline is closed (kept when it yields ≥3 distinct points,
 *  dropped otherwise); committed prims pass through unchanged. */
export function finalizeStrokes(strokes: SketchPrim[], curPts: SketchPt[]): SketchPrim[] {
  const out: SketchPrim[] = [...strokes]
  if (curPts.length >= 3) {
    const ring = closeRing(curPts)
    if (ring) out.push({ type: 'polyline', points: ring })
  }
  return out
}