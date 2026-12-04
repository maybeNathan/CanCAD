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

// The active workplane controller (set by Viewport via scene.workplaneApi).
type WorkplaneApi = {
  getPlane(): { origin: Vec3; normal: Vec3; xAxis: Vec3 }
  placementFor(p: Vec3): { position: Vec3; rotation: Vec3 }
} | undefined
function wpApi(scene: ViewportScene): WorkplaneApi {
  return (scene as any).workplaneApi
}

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
  rotation?: Vec3,
): { kind: ShapeKind; size: Vec3; params: Record<string, ParamValue>; color: string; transform: { position: Vec3; rotation: Vec3 } } {
  const def = SHAPES[kind]!
  const params: Record<string, ParamValue> = {}
  for (const p of def.params) params[p.key] = p.default
  return {
    kind,
    size: def.defaultSize,
    params,
    color: def.defaultColor,
    transform: { position: pos, rotation: rotation ?? [0, 0, 0] },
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
 * Places a new shape at the screen center's hit point on the ACTIVE workplane
 * (default z = 0, or a custom face-aligned plane — see workplane.ts), snapped
 * to the grid in the plane's local frame. If that spot overlaps an existing
 * node's world bbox, tries spiral offsets of 25 mm (in plane-local X/Y) until
 * clear. Selects the new node and returns its id.
 */
export function placeNewShape(kind: ShapeKind, scene: ViewportScene): string | null {
  const def = SHAPES[kind]
  if (!def) return null
  const { canvas } = scene
  const wp = wpApi(scene)

  const raycaster = new THREE.Raycaster()
  raycaster.setFromCamera(new THREE.Vector2(0, 0), scene.camera)

  // Compute the base point + placement rotation on the active plane.
  let basePos: Vec3
  let baseRot: Vec3
  let planeNormal: Vec3
  let planeXAxis: Vec3
  if (wp) {
    // Intersect the center ray with the active plane.
    const frame = wp.getPlane()
    planeNormal = frame.normal
    planeXAxis = frame.xAxis
    const wpAny2 = wp as unknown as { getCustom?: () => unknown }
    if (wpAny2?.getCustom && wpAny2.getCustom() !== null) {
      // Custom face workplane: place at the face origin (where the user
      // clicked) rather than at the view-center ray intersection.
      const placed = wp.placementFor(frame.origin)
      basePos = placed.position
      baseRot = placed.rotation
    } else {
      const p = new THREE.Vector3()
      const hit = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(...frame.normal), -new THREE.Vector3(...frame.normal).dot(new THREE.Vector3(...frame.origin))), p)
      if (!hit) return null
      const placed = wp.placementFor([p.x, p.y, p.z])
      basePos = placed.position
      baseRot = placed.rotation
    }
  } else {
    planeNormal = [0, 0, 1]
    planeXAxis = [1, 0, 0]
    const p = new THREE.Vector3()
    if (!raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), p)) return null
    basePos = [round2(p.x), round2(p.y), 0]
    baseRot = [0, 0, 0]
  }

  const [w, d] = def.defaultSize
  const hw = w / 2 + 1
  const hd = d / 2 + 1

  // Spiral offsets in the plane's local XY frame (rotated by baseRot).
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(baseRot[0] * Math.PI / 180, baseRot[1] * Math.PI / 180, baseRot[2] * Math.PI / 180, 'XYZ'))
  const localToWorld = (lx: number, ly: number, base: Vec3): Vec3 => {
    const v = new THREE.Vector3(lx, ly, 0).applyQuaternion(q).add(new THREE.Vector3(base[0], base[1], base[2]))
    return [round2(v.x), round2(v.y), round2(v.z)]
  }

  const overlapsAt = (pos: Vec3): boolean => overlapsAny(pos[0], pos[1], hw, hd)

  // When placing on a CUSTOM face workplane, put the shape exactly where the
  // center ray hits the plane (stacking on the face is intentional). Only apply
  // the anti-overlap spiral on the default XY workplane.
  const wpAny = wp as unknown as { getCustom?: () => unknown }
  const isCustomPlane = !!(wpAny?.getCustom && wpAny.getCustom() !== null)

  let chosenPos: Vec3 = basePos
  let chosenRot: Vec3 = baseRot
  if (!isCustomPlane && !overlapsAt(basePos)) {
    // Default spot is clear.
  } else if (isCustomPlane) {
    // Custom plane: place exactly at basePos (no spiral).
  } else {
    let found = false
    for (let ring = 1; ring <= 4 && !found; ring++) {
      const r = ring * SNAP_OFFSET
      const offs: Array<[number, number]> = [[r, 0], [-r, 0], [0, r], [0, -r]]
      if (ring >= 2) {
        offs.push([r, r], [r, -r], [-r, r], [-r, -r])
      }
      for (const [ox, oy] of offs) {
        const world: Vec3 = wp
          ? localToWorld(ox, oy, basePos)
          : [round2(basePos[0] + ox), round2(basePos[1] + oy), basePos[2]]
        if (!overlapsAt(world)) {
          chosenPos = world
          found = true
          break
        }
      }
    }
  }

  const id = useStore.getState().addShape(makeInit(kind, chosenPos, chosenRot))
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
  const { canvas, objectsRoot } = scene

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

    const wp = wpApi(scene)

    // If a custom workplane is active, place on it (project drop point).
    const wpAny = wp as unknown as { getCustom?: () => unknown }
    if (wpAny?.getCustom && wpAny.getCustom() !== null) {
      const frame = wp.getPlane()
      const rect = canvas.getBoundingClientRect()
      const px = ((e.clientX - rect.left) / rect.width) * 2 - 1
      const py = -((e.clientY - rect.top) / rect.height) * 2 + 1
      const raycaster = new THREE.Raycaster()
      raycaster.setFromCamera(new THREE.Vector2(px, py), scene.camera)
      const p = new THREE.Vector3()
      const hit = raycaster.ray.intersectPlane(
        new THREE.Plane(new THREE.Vector3(...frame.normal), -new THREE.Vector3(...frame.normal).dot(new THREE.Vector3(...frame.origin))),
        p,
      )
      if (hit) {
        const placed = wp.placementFor([p.x, p.y, p.z])
        useStore.getState().addShape(makeInit(kind, placed.position, placed.rotation))
        scene.requestRender()
        return
      }
    }

    const raycaster = new THREE.Raycaster()
    const rect = canvas.getBoundingClientRect()
    const px = ((e.clientX - rect.left) / rect.width) * 2 - 1
    const py = -((e.clientY - rect.top) / rect.height) * 2 + 1
    raycaster.setFromCamera(new THREE.Vector2(px, py), scene.camera)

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
