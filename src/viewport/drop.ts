// BoolForge viewport — HTML5 drop from the shape library, plus placeNewShape()
// for quick-add buttons.
// The library sets drag data 'application/x-boolforge-shape' = ShapeKind.
// On drop we raycast the drop point against existing meshes first, then the
// workplane (z = 0). If a mesh is hit on its top-ish face the new shape is
// placed on top (z = hit.z); otherwise its base sits at the workplane hit.
// X/Y are snapped to the grid and the new shape is selected.
//
// The dragover/drop listeners are bound in Viewport.tsx via createDropHandlers().
import * as THREE from 'three'
import { useStore } from '../model/store'
import { SHAPES } from '../geometry/shapes'
import { worldBBox } from '../geometry/evaluate'
import type { ParamValue, ShapeKind, Vec3 } from '../model/types'
import type { ViewportScene } from './scene'

export const DRAG_MIME = 'application/x-boolforge-shape'

const SNAP_OFFSET = 25 // mm spiral offset for placeNewShape

function round2(v: number): number {
  return Math.round(v * 100) / 100
}

function snap2d(x: number, y: number): [number, number] {
  const s = useStore.getState().doc.settings
  if (!s.snapEnabled || s.gridStep <= 0) return [x, y]
  return [Math.round(x / s.gridStep) * s.gridStep, Math.round(y / s.gridStep) * s.gridStep]
}

function makeInit(
  kind: ShapeKind,
  pos: Vec3,
): { kind: ShapeKind; size: Vec3; params: Record<string, ParamValue>; color: string; transform: { position: Vec3 } } {
  const def = SHAPES[kind]!
  const params: Record<string, ParamValue> = {}
  for (const p of def.params) params[p.key] = p.default
  return {
    kind,
    size: def.defaultSize,
    params,
    color: def.defaultColor,
    transform: { position: pos },
  }
}

// ---------- placeNewShape (quick-add buttons) ----------

function overlapsAny(cx: number, cy: number, hw: number, hd: number): boolean {
  const doc = useStore.getState().doc
  const eps = 0.01
  for (const id of doc.rootOrder) {
    const node = doc.nodes[id]
    if (!node || node.hidden) continue
    let bb: { min: Vec3; max: Vec3 }
    try {
      bb = worldBBox(doc, id)
    } catch {
      continue
    }
    if (
      cx - hw < bb.max[0] + eps &&
      cx + hw > bb.min[0] - eps &&
      cy - hd < bb.max[1] + eps &&
      cy + hd > bb.min[1] - eps
    ) {
      return true
    }
  }
  return false
}

/**
 * Places a new shape at the screen center's workplane hit point (snapped to
 * the grid). If that spot overlaps an existing node's world bbox, tries spiral
 * offsets of 25 mm until clear. Selects the new node and returns its id.
 */
export function placeNewShape(kind: ShapeKind, scene: ViewportScene): string | null {
  const def = SHAPES[kind]
  if (!def) return null
  const { canvas, camera } = scene

  const raycaster = new THREE.Raycaster()
  raycaster.setFromCamera(new THREE.Vector2(0, 0), camera)
  const planePoint = new THREE.Vector3()
  let cx = 0
  let cy = 0
  if (raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), planePoint)) {
    cx = planePoint.x
    cy = planePoint.y
  }
  let [sx, sy] = snap2d(cx, cy)

  const [w, d] = def.defaultSize
  const hw = w / 2 + 1
  const hd = d / 2 + 1
  const candidates: Array<[number, number]> = [[sx, sy]]
  for (let ring = 1; ring <= 4; ring++) {
    const r = ring * SNAP_OFFSET
    candidates.push([sx + r, sy], [sx - r, sy], [sx, sy + r], [sx, sy - r])
    if (ring >= 2) {
      candidates.push([sx + r, sy + r], [sx + r, sy - r], [sx - r, sy + r], [sx - r, sy - r])
    }
  }
  for (const [px, py] of candidates) {
    if (!overlapsAny(px, py, hw, hd)) {
      sx = px
      sy = py
      break
    }
  }

  const id = useStore.getState().addShape(makeInit(kind, [round2(sx), round2(sy), 0]))
  scene.requestRender()
  return id
}

// ---------- Drop handlers ----------

/**
 * Returns { onDragOver, onDrop } to attach to the viewport container.
 * onDragOver calls preventDefault only when the shape MIME type is present.
 */
export function createDropHandlers(scene: ViewportScene): {
  onDragOver: (e: DragEvent) => void
  onDrop: (e: DragEvent) => void
} {
  const { canvas, camera, objectsRoot } = scene

  const onDragOver = (e: DragEvent): void => {
    if (!e.dataTransfer) return
    const types = Array.from(e.dataTransfer.types)
    if (types.includes(DRAG_MIME)) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    }
  }

  const onDrop = (e: DragEvent): void => {
    if (!e.dataTransfer) return
    const kind = e.dataTransfer.getData(DRAG_MIME) as ShapeKind
    if (!kind || !SHAPES[kind]) return
    e.preventDefault()

    const raycaster = new THREE.Raycaster()
    const rect = canvas.getBoundingClientRect()
    const px = ((e.clientX - rect.left) / rect.width) * 2 - 1
    const py = -((e.clientY - rect.top) / rect.height) * 2 + 1
    raycaster.setFromCamera(new THREE.Vector2(px, py), camera)

    // First: existing meshes.
    let x = 0
    let y = 0
    let z = 0
    let hitMesh = false
    const hits = raycaster.intersectObjects(objectsRoot.children, false)
    for (const hit of hits) {
      const obj = hit.object as THREE.Mesh
      if (!obj.userData || !obj.userData.nodeId || !hit.face) continue
      const normalWorld = hit.face.normal.clone().transformDirection(obj.matrixWorld)
      hitMesh = true
      x = hit.point.x
      y = hit.point.y
      // Top-ish surface → place on top; otherwise fall back to workplane z.
      z = normalWorld.z > 0.3 ? hit.point.z : 0
      break
    }
    if (!hitMesh) {
      // Workplane fallback: z = 0.
      const planePoint = new THREE.Vector3()
      if (raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), planePoint)) {
        x = planePoint.x
        y = planePoint.y
      }
    }

    const [sx, sy] = snap2d(x, y)
    useStore.getState().addShape(makeInit(kind, [round2(sx), round2(sy), round2(z)]))
    scene.requestRender()
  }

  return { onDragOver, onDrop }
}
