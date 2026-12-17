// CanCAD viewport — wall-check overlay: amber mesh over faces thinner than
// the minimum wall. Runs the pure analysis from ../geometry/wallThickness on
// the node's world-space geometry and paints flagged triangles into
// scene.overlayRoot. Same lifecycle as the print-check overlay (one node at
// a time, module-level handle, cleared before each run).
import * as THREE from 'three'
import { evaluateWorld } from '../geometry/evaluate'
import { toBufferGeometry } from '../geometry/kernel'
import { analyzeWallThickness, collectThinPositions } from '../geometry/wallThickness'
import type { WallThicknessStats } from '../geometry/wallThickness'
import type { Doc } from '../model/types'
import type { ViewportScene } from './scene'

export interface WallCheckOk {
  ok: true
  stats: WallThicknessStats
  minWallMm: number
}
export interface WallCheckErr {
  ok: false
  reason: string
}
export type WallCheckResult = WallCheckOk | WallCheckErr

// Module-level handle to the current overlay (one node checked at a time).
let overlay: THREE.Mesh | null = null

export function clearWallCheck(scene: ViewportScene): void {
  if (!overlay) return
  scene.overlayRoot.remove(overlay)
  overlay.geometry.dispose()
  ;(overlay.material as THREE.Material).dispose()
  overlay = null
  scene.requestRender()
}

export function runWallCheck(
  scene: ViewportScene,
  doc: Doc,
  nodeId: string,
  minWallMm = 1.2,
): WallCheckResult {
  clearWallCheck(scene)
  const node = doc.nodes[nodeId]
  if (!node) return { ok: false, reason: `node ${nodeId} not found` }

  let geometry: THREE.BufferGeometry
  try {
    const world = evaluateWorld(doc, nodeId) // we own it
    try {
      geometry = toBufferGeometry(world)
    } finally {
      world.delete()
    }
  } catch (err) {
    return { ok: false, reason: `could not evaluate geometry: ${String(err)}` }
  }

  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute | undefined
  const norAttr = geometry.getAttribute('normal') as THREE.BufferAttribute | undefined
  if (!posAttr) {
    geometry.dispose()
    return { ok: false, reason: 'geometry has no positions' }
  }
  const positions = posAttr.array as Float32Array
  const normals = norAttr ? (norAttr.array as Float32Array) : undefined

  const { flagged, stats } = analyzeWallThickness(positions, normals, { minWallMm })
  const overlayPositions = collectThinPositions(positions, flagged)
  geometry.dispose()

  if (overlayPositions.length > 0) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(overlayPositions, 3))
    const m = new THREE.MeshBasicMaterial({
      color: 0xf59e0b, // amber — distinct from the red overhang overlay
      side: THREE.DoubleSide,
      // Sit slightly in front of the real surface so both are visible.
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
    overlay = new THREE.Mesh(g, m)
    overlay.name = 'wall-check-overlay'
    overlay.raycast = () => {} // never intercept picking
    scene.overlayRoot.add(overlay)
  }
  scene.requestRender()
  return { ok: true, stats, minWallMm }
}