// BoolForge viewport — Workplane tool (Tinkercad's "W" tool).
// Active via toolbar button or the W key (exposed as __bf.setWorkplaneTool).
// While active:
//  - hovering a face shows a translucent blue preview grid aligned with that face
//  - clicking a face sets a CUSTOM workplane { origin, normal, xAxis } stored
//    HERE (not in the doc) and draws a 100×100 mm orange-bordered grid on it
//  - clicking empty space (or the main workplane) resets to the default XY plane
// New shapes (placeNewShape / drop) are placed on the active plane: position =
// point on plane, rotation = eulerForNormal(normal, xAxis) so local +Z follows
// the plane normal and local +X follows the plane xAxis.
import { isCameraDrag } from './scene'
import * as THREE from 'three'
import { useStore } from '../model/store'
import { worldBBox } from '../geometry/evaluate'
import { eulerForNormal, DEFAULT_WORKPLANE, projectToPlane, type WorkplaneFrame } from './workplaneMath'
import type { Vec3 } from '../model/types'
import type { ViewportScene } from './scene'

const GRID_SIZE = 100 // mm square for the custom workplane
const GRID_STEP = 10 // mm lines
const ORANGE = '#ff8a3c'

function v3(a: Vec3): THREE.Vector3 {
  return new THREE.Vector3(a[0], a[1], a[2])
}

/** Builds a 100×100 mm grid group centered at the origin of its local frame
 *  (local XY = plane tangent plane, local Z = normal). Border color is orange
 *  for the custom grid, the default blue for the preview. */
function buildGrid(borderColor: number, opacity: number): THREE.Group {
  const g = new THREE.Group()
  const half = GRID_SIZE / 2
  const pts: number[] = []
  for (let x = -half; x <= half + 1e-6; x += GRID_STEP) {
    pts.push(x, -half, 0, x, half, 0)
  }
  for (let y = -half; y <= half + 1e-6; y += GRID_STEP) {
    pts.push(-half, y, 0, half, y, 0)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3))
  const mat = new THREE.LineBasicMaterial({
    color: 0x3b82f6,
    transparent: true,
    opacity,
    depthTest: false,
  })
  const lines = new THREE.LineSegments(geo, mat)
  lines.renderOrder = 950
  lines.raycast = () => {}
  g.add(lines)

  // Border rectangle.
  const b = half
  const borderGeo = new THREE.BufferGeometry()
  borderGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(
      new Float32Array([
        -b, -b, 0, b, -b, 0,
        b, -b, 0, b, b, 0,
        b, b, 0, -b, b, 0,
        -b, b, 0, -b, -b, 0,
      ]),
      3,
    ),
  )
  const borderMat = new THREE.LineBasicMaterial({ color: borderColor, transparent: true, opacity: 0.95, depthTest: false })
  const border = new THREE.LineSegments(borderGeo, borderMat)
  border.renderOrder = 951
  border.raycast = () => {}
  g.add(border)
  return g
}

function gridQuaternion(frame: WorkplaneFrame): THREE.Quaternion {
  const n = v3(frame.normal).normalize()
  let x = v3(frame.xAxis).normalize()
  x.addScaledVector(n, -x.dot(n))
  if (x.lengthSq() < 1e-20) x.set(1, 0, 0).addScaledVector(n, -v3([1, 0, 0]).dot(n)).normalize()
  const y = new THREE.Vector3().crossVectors(n, x).normalize()
  const m = new THREE.Matrix4().makeBasis(x, y, n)
  return new THREE.Quaternion().setFromRotationMatrix(m)
}

export interface ViewportWorkplane {
  setActive(active: boolean): void
  isActive(): boolean
  /** The active plane (default or custom). */
  getPlane(): WorkplaneFrame
  /** Custom workplane state (null = default XY plane). For debug/e2e. */
  getCustom(): WorkplaneFrame | null
  reset(): void
  dispose(): void
}

export function createWorkplane(scene: ViewportScene): ViewportWorkplane {
  const { canvas, objectsRoot, overlayRoot } = scene
  const container = canvas.parentElement as HTMLElement
  const raycaster = new THREE.Raycaster()
  let disposed = false

  let active = false
  let custom: WorkplaneFrame | null = null

  // ---------- Grid groups ----------
  const customGrid = buildGrid(new THREE.Color(ORANGE).getHex(), 0.9)
  customGrid.name = 'customWorkplaneGrid'
  customGrid.visible = false
  scene.scene.add(customGrid)

  const previewGrid = buildGrid(new THREE.Color(0x3b82f6).getHex(), 0.55)
  previewGrid.name = 'workplanePreviewGrid'
  previewGrid.visible = false
  scene.scene.add(previewGrid)

  // ---------- "Reset workplane" chip ----------
  const chip = document.createElement('div')
  chip.textContent = 'Reset workplane'
  chip.style.cssText =
    'position:absolute;left:12px;bottom:44px;z-index:30;display:none;pointer-events:auto;' +
    'padding:4px 10px;background:rgba(255,138,60,0.92);color:#fff;border-radius:6px;' +
    "font:600 11px -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;cursor:pointer;user-select:none;" +
    'box-shadow:0 1px 4px rgba(0,0,0,0.18)'
  container.appendChild(chip)
  chip.addEventListener('click', (e) => {
    e.stopPropagation()
    reset()
  })

  const applyVisibility = (): void => {
    customGrid.visible = custom !== null
    previewGrid.visible = false
    chip.style.display = custom !== null ? 'block' : 'none'
    scene.requestRender()
  }

  const updateCustomGrid = (): void => {
    if (!custom) return
    customGrid.position.copy(v3(custom.origin))
    customGrid.quaternion.copy(gridQuaternion(custom))
  }

  // ---------- Plane resolution ----------
  const currentPlane = (): WorkplaneFrame => custom ?? DEFAULT_WORKPLANE

  // Placement helper for drop.ts / placeNewShape: project the world hit point
  // onto the active plane and compute the rotation (local +Z → normal, +X → xAxis).
  const placementFor = (worldPoint: Vec3): { position: Vec3; rotation: Vec3 } => {
    const frame = currentPlane()
    const pos = projectToPlane(frame, worldPoint)
    return { position: pos, rotation: eulerForNormal(frame.normal, frame.xAxis) }
  }

  const reset = (): void => {
    custom = null
    applyVisibility()
  }

  const setActive = (v: boolean): void => {
    active = v
    if (!v) {
      previewGrid.visible = false
      canvas.style.cursor = ''
    }
    applyVisibility()
  }

  // ---------- Raycast helpers ----------
  const pointerNDC = (e: PointerEvent): THREE.Vector2 => {
    const rect = canvas.getBoundingClientRect()
    return new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    )
  }

  const pickFace = (e: PointerEvent): { point: THREE.Vector3; normal: THREE.Vector3 } | null => {
    const ndc = pointerNDC(e)
    raycaster.setFromCamera(ndc, scene.camera)
    const hits = raycaster.intersectObjects(objectsRoot.children, false)
    for (const hit of hits) {
      const obj = hit.object as THREE.Mesh
      if (!hit.face) continue
      // Only real meshes (skip line/edge overlays, which have noop raycast
      // anyway, but guard defensively).
      if (!obj.isMesh) continue
      // Transform the mesh face normal into world space.
      const normalWorld = hit.face.normal.clone().transformDirection(obj.matrixWorld).normalize()
      return { point: hit.point.clone(), normal: normalWorld }
    }
    return null
  }

  const pickWorkplane = (e: PointerEvent): THREE.Vector3 | null => {
    const ndc = pointerNDC(e)
    raycaster.setFromCamera(ndc, scene.camera)
    const p = new THREE.Vector3()
    if (!raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), p)) return null
    return p
  }

  const xAxisFromCamera = (normal: THREE.Vector3): THREE.Vector3 => {
    // For axis-aligned faces, snap the local X axis to a world axis so the
    // resulting Euler rotation is canonical (e.g. top face → identity, +X face
    // → +90° about Y). Otherwise project the camera forward onto the plane.
    const eps = 0.05
    if (normal.z > 1 - eps) return v3([1, 0, 0])   // +Z top → X
    if (normal.z < eps - 1) return v3([1, 0, 0])   // -Z bottom → X
    if (normal.x > 1 - eps) return v3([0, 0, 1])   // +X right → Z (local X up)
    if (normal.x < eps - 1) return v3([0, 0, 1])   // -X left → Z
    if (normal.y > 1 - eps) return v3([1, 0, 0])   // +Y back → X
    if (normal.y < eps - 1) return v3([1, 0, 0])   // -Y front → X
    const camDir = new THREE.Vector3()
    ;(scene.camera as THREE.Camera).getWorldDirection(camDir)
    let x = camDir.clone().addScaledVector(normal, -camDir.dot(normal))
    if (x.lengthSq() < 1e-12) x.set(1, 0, 0).addScaledVector(normal, -v3([1, 0, 0]).dot(normal))
    return x.normalize()
  }

  // ---------- Pointer interaction (capture=true, registered before selection) ----------
  let downPos: { x: number; y: number } | null = null

  const onPointerDown = (e: PointerEvent): void => {
    if (!active || e.button !== 0) return
    if (isCameraDrag(e)) return // Ctrl-drag = camera
    downPos = { x: e.clientX, y: e.clientY }
    // Block selection / gizmo handling for this click.
    e.stopImmediatePropagation()
    e.preventDefault()
  }

  const onPointerUp = (e: PointerEvent): void => {
    if (!active || e.button !== 0 || !downPos) return
    const wasClick = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) < 4
    downPos = null
    if (!wasClick) return
    const face = pickFace(e)
    if (face) {
      // Custom workplane on this face.
      const normal = face.normal.toArray() as Vec3
      const xAxis = xAxisFromCamera(face.normal).toArray() as Vec3
      custom = { origin: face.point.toArray() as Vec3, normal, xAxis }
      updateCustomGrid()
      applyVisibility()
    } else {
      // Empty space or the main workplane → reset to default.
      reset()
    }
  }

  const onPointerMove = (e: PointerEvent): void => {
    if (!active) return
    const face = pickFace(e)
    if (face) {
      const frame: WorkplaneFrame = {
        origin: face.point.toArray() as Vec3,
        normal: face.normal.toArray() as Vec3,
        xAxis: xAxisFromCamera(face.normal).toArray() as Vec3,
      }
      previewGrid.visible = true
      previewGrid.position.copy(face.point)
      previewGrid.quaternion.copy(gridQuaternion(frame))
      canvas.style.cursor = 'crosshair'
      scene.requestRender()
    } else {
      if (previewGrid.visible) {
        previewGrid.visible = false
        scene.requestRender()
      }
      // Hovering the main workplane signals "reset" with the default cursor.
      const wp = pickWorkplane(e)
      canvas.style.cursor = wp ? 'pointer' : ''
    }
  }

  canvas.addEventListener('pointerdown', onPointerDown, true)
  canvas.addEventListener('pointerup', onPointerUp, true)
  canvas.addEventListener('pointermove', onPointerMove)

  // ---------- Debug hooks ----------
  ;(window as any).__bf = (window as any).__bf ?? {}
  ;(window as any).__bf.debugWorkplane = (): { active: boolean; plane: WorkplaneFrame | null } => ({
    active,
    plane: custom,
  })
  // Face-projection probe for e2e: project a node's bbox center/top face center
  // to canvas-relative screen coords.
  ;(window as any).__bf.debugProjectBoxFace = (nodeId: string, face: 'top' | 'right' | 'left' | 'front' | 'back' | 'bottom'): [number, number] | null => {
    const doc = useStore.getState().doc
    const node = doc.nodes[nodeId]
    if (!node) return null
    try {
      const bb = worldBBox(doc, nodeId) as { min: Vec3; max: Vec3 }
      let p: THREE.Vector3
      switch (face) {
        case 'top': p = new THREE.Vector3((bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2, bb.max[2]); break
        case 'bottom': p = new THREE.Vector3((bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2, bb.min[2]); break
        case 'right': p = new THREE.Vector3(bb.max[0], (bb.min[1] + bb.max[1]) / 2, (bb.min[2] + bb.max[2]) / 2); break
        case 'left': p = new THREE.Vector3(bb.min[0], (bb.min[1] + bb.max[1]) / 2, (bb.min[2] + bb.max[2]) / 2); break
        case 'front': p = new THREE.Vector3((bb.min[0] + bb.max[0]) / 2, bb.min[1], (bb.min[2] + bb.max[2]) / 2); break
        case 'back': p = new THREE.Vector3((bb.min[0] + bb.max[0]) / 2, bb.max[1], (bb.min[2] + bb.max[2]) / 2); break
      }
      const rect = canvas.getBoundingClientRect()
      const v = p.project(scene.camera)
      if (!isFinite(v.x) || !isFinite(v.y)) return null
      return [((v.x + 1) / 2) * rect.width, ((1 - v.y) / 2) * rect.height]
    } catch {
      return null
    }
  }
  // Placement probe (used by e2e to verify plane math end-to-end).
  ;(window as any).__bf.debugWorkplanePlacement = (wx: number, wy: number, wz: number) =>
    placementFor([wx, wy, wz])
  // Raycast probe: what mesh face (if any) is hit at canvas-relative (px, py)?
  ;(window as any).__bf.debugRayAt = (px: number, py: number) => {
    const rect = canvas.getBoundingClientRect()
    const ndc = new THREE.Vector2(
      ((px - rect.left) / rect.width) * 2 - 1,
      -((py - rect.top) / rect.height) * 2 + 1,
    )
    raycaster.setFromCamera(ndc, scene.camera)
    const hits = raycaster.intersectObjects(objectsRoot.children, false)
    const out: unknown[] = []
    for (const hit of hits.slice(0, 3)) {
      const obj = hit.object as THREE.Mesh
      out.push({
        isMesh: !!obj.isMesh,
        nodeId: (obj.userData as any)?.nodeId ?? null,
        point: hit.point.toArray().map((v) => +v.toFixed(2)),
        normal: hit.face ? hit.face.normal.clone().transformDirection(obj.matrixWorld).toArray().map((v) => +v.toFixed(3)) : null,
      })
    }
    return out
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    canvas.removeEventListener('pointerdown', onPointerDown, true)
    canvas.removeEventListener('pointerup', onPointerUp, true)
    canvas.removeEventListener('pointermove', onPointerMove)
    chip.remove()
    scene.scene.remove(customGrid)
    scene.scene.remove(previewGrid)
    customGrid.traverse((o) => {
      const m = o as THREE.Mesh
      if (m.geometry) m.geometry.dispose()
      if (m.material) {
        const mats = Array.isArray(m.material) ? m.material : [m.material]
        mats.forEach((mm) => mm.dispose())
      }
    })
    previewGrid.traverse((o) => {
      const m = o as THREE.Mesh
      if (m.geometry) m.geometry.dispose()
      if (m.material) {
        const mats = Array.isArray(m.material) ? m.material : [m.material]
        mats.forEach((mm) => mm.dispose())
      }
    })
    delete (window as any).__bf.debugWorkplane
    delete (window as any).__bf.debugProjectBoxFace
    delete (window as any).__bf.debugWorkplanePlacement
    delete (window as any).__bf.debugRayAt
  }

  applyVisibility()
  scene.requestRender()

  return {
    setActive,
    isActive: () => active,
    getPlane: currentPlane,
    getCustom: () => custom,
    reset,
    placementFor,
    dispose,
  } as ViewportWorkplane & { placementFor: (p: Vec3) => { position: Vec3; rotation: Vec3 } }
}
