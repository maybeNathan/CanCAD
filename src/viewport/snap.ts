// Geometry snapping — pure math, no three.js, unit-tested (tests/snap.test.ts).
//
// v1 (night shift 2026-12-15): snap points derived from node bounding boxes /
// round-kind axes, selected in SCREEN space (nearest candidate within a pixel
// threshold of the cursor). Wired into move-drag in viewport/selection.ts when
// doc.settings.snapEnabled; grid snap remains the fallback when no candidate
// is near. Semantics: the point grabbed at drag start lands ON the snap target.
import type { Doc, ShapeNode, Vec3 } from '../model/types'

/** Kinds whose silhouette is rotationally symmetric: AABB corners are not on
 *  the surface, so we snap to the center and the top/bottom axis points only. */
const ROUND_KINDS = new Set([
  'cylinder', 'cone', 'sphere', 'torus', 'tube', 'halfSphere', 'paraboloid',
  'nut', 'screw', 'spring', 'icosahedron',
])

export interface SnapCandidate {
  nodeId: string
  point: Vec3 // world-space mm
}

export interface SnapTarget extends SnapCandidate {
  screen: { x: number; y: number }
  dist: number // px from cursor
}

/** Local-space snap points of a shape node. The local origin is the CENTER OF
 *  THE FOOTPRINT AT THE BOTTOM (fitToSize / ARCHITECTURE.md): x/y span
 *  ±size/2 but z runs from 0 (base) to h (top) — NOT ±h/2.
 *  Box-ish kinds get 8 corners (z = 0 and z = h) + 12 edge midpoints
 *  (bottom/top ring midpoints at z = 0/h, vertical-edge midpoints at z = h/2)
 *  + 6 face centers (bottom [0,0,0], top [0,0,h], sides at z = h/2);
 *  round kinds get bottom center, top center and middle axis points. */
export function localSnapPoints(node: ShapeNode): Vec3[] {
  const [w, d, h] = node.size
  const hx = w / 2
  const hy = d / 2
  if (ROUND_KINDS.has(node.kind)) {
    return [
      [0, 0, 0],
      [0, 0, h],
      [0, 0, h / 2],
    ]
  }
  const pts: Vec3[] = []
  // 8 corners: x/y at ±size/2, z at 0 (bottom) and h (top)
  for (const sx of [-hx, hx])
    for (const sy of [-hy, hy])
      for (const sz of [0, h]) pts.push([sx, sy, sz])
  // 12 edge midpoints: bottom ring z=0, top ring z=h, vertical edges z=h/2
  for (const a of [-1, 1]) {
    pts.push([a * hx, 0, 0], [0, a * hy, 0]) // bottom ring
    pts.push([a * hx, 0, h], [0, a * hy, h]) // top ring
    for (const b of [-1, 1]) pts.push([a * hx, b * hy, h / 2]) // vertical edges
  }
  // 6 face centers: bottom, top, and the four sides at mid-height
  pts.push([0, 0, 0], [0, 0, h], [hx, 0, h / 2], [-hx, 0, h / 2], [0, hy, h / 2], [0, -hy, h / 2])
  return pts
}

const DEG = Math.PI / 180

/** Rotate a vector by Euler XYZ degrees — matches THREE.Euler order 'XYZ'
 *  (R = Rx·Ry·Rz; verified against three in tests/snap.test.ts). */
export function rotateEulerXYZ(v: Vec3, rot: Vec3): Vec3 {
  const [cx, sx] = [Math.cos(rot[0] * DEG), Math.sin(rot[0] * DEG)]
  const [cy, sy] = [Math.cos(rot[1] * DEG), Math.sin(rot[1] * DEG)]
  const [cz, sz] = [Math.cos(rot[2] * DEG), Math.sin(rot[2] * DEG)]
  // Rz first
  const x1 = v[0] * cz - v[1] * sz
  const y1 = v[0] * sz + v[1] * cz
  const z1 = v[2]
  // then Ry
  const x2 = x1 * cy + z1 * sy
  const z2 = -x1 * sy + z1 * cy
  // then Rx
  return [x2, y1 * cx - z2 * sx, y1 * sx + z2 * cx]
}

/** Snap points of a node in world space (local → Euler XYZ rotation → translate).
 *  v1 only handles top-level nodes (parentId === null): group children live in
 *  parent space and would need the full parent chain. */
export function worldSnapPoints(node: ShapeNode): SnapCandidate[] {
  return localSnapPoints(node).map((p) => ({
    nodeId: node.id,
    point: (() => {
      const r = rotateEulerXYZ(p, node.transform.rotation)
      return [r[0] + node.transform.position[0], r[1] + node.transform.position[1], r[2] + node.transform.position[2]] as Vec3
    })(),
  }))
}

/** All snap candidates in the doc, excluding the given node ids (the moving
 *  selection) and hidden nodes / groups / group children (see worldSnapPoints). */
export function docSnapCandidates(doc: Doc, excludeIds: Set<string>): SnapCandidate[] {
  const out: SnapCandidate[] = []
  for (const node of Object.values(doc.nodes)) {
    if (node.type !== 'shape') continue
    if (node.parentId !== null) continue
    if (node.hidden) continue
    if (excludeIds.has(node.id)) continue
    out.push(...worldSnapPoints(node))
  }
  return out
}

/** Nearest candidate (in screen px) to the cursor within thresholdPx.
 *  `project` maps a world point to canvas px or null (behind camera etc).
 *  `exclude` filters candidates (e.g. the nodes being moved). Pure. */
export function findSnapTarget(
  candidates: SnapCandidate[],
  project: (p: Vec3) => { x: number; y: number } | null,
  cursor: { x: number; y: number },
  thresholdPx: number,
  exclude: (nodeId: string) => boolean = () => false,
): SnapTarget | null {
  let best: SnapTarget | null = null
  for (const c of candidates) {
    if (exclude(c.nodeId)) continue
    const s = project(c.point)
    if (!s) continue
    const dist = Math.hypot(s.x - cursor.x, s.y - cursor.y)
    if (dist > thresholdPx) continue
    if (best === null || dist < best.dist) {
      best = { nodeId: c.nodeId, point: c.point, screen: s, dist }
    }
  }
  return best
}