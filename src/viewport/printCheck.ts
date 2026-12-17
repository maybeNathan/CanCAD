// CanCAD viewport — print-check overlay: red mesh over overhang faces.
// Runs the pure analysis from ../geometry/printability on the node's
// world-space geometry and paints flagged triangles into scene.overlayRoot.
import * as THREE from 'three'
import { evaluateWorld } from '../geometry/evaluate'
import { toBufferGeometry } from '../geometry/kernel'
import { analyzeOverhangs, collectFlaggedPositions } from '../geometry/printability'
import type { OverhangStats } from '../geometry/printability'
import type { Doc } from '../model/types'
import type { ViewportScene } from './scene'

export interface PrintCheckOk {
  ok: true
  stats: OverhangStats
  thresholdDeg: number
}
export interface PrintCheckErr {
  ok: false
  reason: string
}
export type PrintCheckResult = PrintCheckOk | PrintCheckErr

// Module-level handle to the current overlay (one node checked at a time).
let overlay: THREE.Mesh | null = null

export function clearPrintCheck(scene: ViewportScene): void {
  if (!overlay) return
  scene.overlayRoot.remove(overlay)
  overlay.geometry.dispose()
  ;(overlay.material as THREE.Material).dispose()
  overlay = null
  scene.requestRender()
}

export function runPrintCheck(
  scene: ViewportScene,
  doc: Doc,
  nodeId: string,
  thresholdDeg = 45,
): PrintCheckResult {
  clearPrintCheck(scene)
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
  const normals = norAttr ? (norAttr.array as Float32Array) : new Float32Array(positions.length)

  const { flagged, stats } = analyzeOverhangs(positions, normals, { thresholdDeg })
  const overlayPositions = collectFlaggedPositions(positions, flagged)
  geometry.dispose()

  if (overlayPositions.length > 0) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(overlayPositions, 3))
    const m = new THREE.MeshBasicMaterial({
      color: 0xe5484d,
      side: THREE.DoubleSide,
      // Sit slightly in front of the real surface so both are visible.
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
    overlay = new THREE.Mesh(g, m)
    overlay.name = 'print-check-overlay'
    overlay.raycast = () => {} // never intercept picking
    scene.overlayRoot.add(overlay)
  }
  scene.requestRender()
  return { ok: true, stats, thresholdDeg }
}