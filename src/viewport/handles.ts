// CanCAD viewport — Tinkercad-style direct-manipulation handles for a
// single selected, unlocked ShapeNode:
//  - 4 bottom-corner squares + 4 bottom edge-midpoint squares (resize W/D,
//    opposite corner/edge fixed in world space, rotation-correct)
//  - a height handle (top center, with a thin vertical line) — drag changes H, base stays
//  - a lift cone above it — drag changes position.z (Tinkercad's black cone)
//  - rotation arcs (Z + X/Y) near the bbox — drag rotates about that axis
//    through the bbox center, snapping to rotateStep (Shift = 1°)
// Handles are screen-constant (~9 px spheres scaled per frame), rendered on top
// (depthTest false, high renderOrder), and hit-tested by screen distance before
// mesh picking (registered on pointerdown with capture=true).
import { isCameraDrag } from './scene'
import * as THREE from 'three'
import { useStore, getState } from '../model/store'
import { eulerToQuat, quatToEuler, scaleNodes } from '../model/ops'
import { rotateAboutCenter } from './pivot'
import { worldBBox, evaluateWorld } from '../geometry/evaluate'
import { THEME, type ViewportScene } from './scene'
import type { Doc, Vec3 } from '../model/types'

const DEG2RAD = Math.PI / 180
const MIN_SIZE = 0.1 // mm
const HANDLE_PX = 9 // screen-constant handle size (CSS px)
const RESIZE_HANDLE_PX = 6.5 // corner / edge / height (resize) handles are drawn smaller
const RESIZE_HANDLE_COLOR = 0x111111
const isResizeKind = (k: string): boolean => !(k === 'lift' || k === 'rz' || k === 'rx' || k === 'ry')
const HIT_RADIUS_PX = 14
const LABEL_OFFSET_PX = 16

// ---------- Pure math (exported for unit tests) ----------

/**
 * Corner resize: the handle's local point moves from `localOrig` to
 * `localNew`; the opposite point `localFixed` stays fixed in world space.
 * Because the local origin sits at the bbox center, the origin moves to the
 * midpoint of the fixed and dragged corners. Returns the origin shift (local frame) and the new
 * W/D sizes (absolute distance from the fixed point, clamped to MIN_SIZE).
 */
export function cornerResizePosition(
  localFixed: [number, number],
  localOrig: [number, number],
  localNew: [number, number],
  half0: [number, number],
): { pos: [number, number]; size: [number, number] } {
  // New center = midpoint of fixed and dragged corner; old center is the local origin.
  const pos: [number, number] = [
    (localNew[0] + localFixed[0]) / 2,
    (localNew[1] + localFixed[1]) / 2,
  ]
  let w = Math.abs(localNew[0] - localFixed[0])
  let d = Math.abs(localNew[1] - localFixed[1])
  if (w < MIN_SIZE) w = MIN_SIZE
  if (d < MIN_SIZE) d = MIN_SIZE
  return { pos, size: [w, d] }
}

/**
 * Edge resize: only `axis` changes; the opposite edge (`localFixed`) is fixed,
 * so the bbox center shifts by (newSize/2 − half0) along that axis.
 */
export function edgeResizeSize(
  axis: 0 | 1,
  localFixed: [number, number],
  localOrig: [number, number],
  localNew: [number, number],
  half0: [number, number],
): { size: [number, number]; centerShift: [number, number] } {
  const size: [number, number] = [half0[0] * 2, half0[1] * 2]
  let s = Math.abs(localNew[axis] - localFixed[axis])
  if (s < MIN_SIZE) s = MIN_SIZE
  size[axis] = s
  const centerShift: [number, number] = [0, 0]
  centerShift[axis] = s / 2 - half0[axis]
  return { size, centerShift }
}

export function snapValue(v: number, step: number, enabled: boolean): number {
  if (!enabled || step <= 0) return v
  return Math.round(v / step) * step
}

export interface GroupBox {
  min: [number, number, number]
  max: [number, number, number]
}

export type GroupHandleKind = 'gc00' | 'gc10' | 'gc11' | 'gc01' | 'gh'

/**
 * Group / multi-selection resize: compute the scale factor (per axis) and the
 * world-space pivot (the opposite corner / base center that stays fixed) for
 * dragging a corner or the height handle of an axis-aligned bbox.
 *
 * `cursor` is the dragged point in world XY (corners) or world Z (height).
 * Sizes are clamped to MIN_SIZE and may be snapped to `step` (0 = no snap).
 * Corner handles scale X & Y about the opposite bottom corner; the height
 * handle scales Z about the bbox base center. `uniform` (Shift) forces one
 * factor across all three axes (corner: mean of X/Y; height: current factor).
 */
export function groupResizeFactor(
  kind: GroupHandleKind,
  box: GroupBox,
  cursor: { x: number; y: number; z: number },
  step: number,
  uniform: boolean,
): { factor: Vec3; pivot: Vec3 } {
  const [minX, minY, minZ] = box.min
  const [maxX, maxY, maxZ] = box.max
  const w = Math.max(MIN_SIZE, maxX - minX)
  const d = Math.max(MIN_SIZE, maxY - minY)
  const h = Math.max(MIN_SIZE, maxZ - minZ)
  const snap = (v: number): number => (step > 0 ? Math.max(MIN_SIZE, snapValue(v, step, true)) : Math.max(MIN_SIZE, v))

  if (kind === 'gh') {
    const nh = snap(cursor.z - minZ)
    const f = nh / h
    return {
      factor: uniform ? [f, f, f] : [1, 1, f],
      pivot: [(minX + maxX) / 2, (minY + maxY) / 2, minZ],
    }
  }

  // Corner: the dragged corner is at (sx, sy); the OPPOSITE corner is the pivot.
  const sx = kind === 'gc10' || kind === 'gc11' ? 1 : -1
  const sy = kind === 'gc01' || kind === 'gc11' ? 1 : -1
  // Dragging the +X corner fixes the -X corner (and vice versa).
  const px = sx > 0 ? minX : maxX
  const py = sy > 0 ? minY : maxY
  const nw = snap(Math.abs(cursor.x - px))
  const nd = snap(Math.abs(cursor.y - py))
  let fx = nw / w
  let fy = nd / d
  let fz = 1
  if (uniform) {
    const f = (fx + fy) / 2
    fx = fy = fz = f
  }
  return { factor: [fx, fy, fz], pivot: [px, py, minZ] }
}

/**
 * Axis-aligned world bbox over the given node ids. For a single GroupNode the
 * group's evaluated geometry is used directly; otherwise every selected node is
 * evaluated (and unioned) to get the combined footprint.
 */
export function groupWorldBBox(doc: Doc, ids: string[]): GroupBox | null {
  try {
    if (ids.length === 1) {
      const node = doc.nodes[ids[0]]
      if (!node) return null
      const bb = worldBBox(doc, ids[0]) as GroupBox
      // Empty geometry (e.g. a group of only holes) collapses to a point: no handles.
      if (node.type === 'group' && bb.min.every((v, i) => v === bb.max[i])) return null
      return bb
    }
    // Multi-selection: combine per-node world bboxes (no CSG needed).
    let out: GroupBox | null = null
    for (const id of ids) {
      const node = doc.nodes[id]
      if (!node || node.hidden) continue
      const bb = worldBBox(doc, id) as GroupBox
      if (!out) out = { min: [...bb.min] as Vec3, max: [...bb.max] as Vec3 }
      else for (let i = 0; i < 3; i++) { out.min[i] = Math.min(out.min[i], bb.min[i]); out.max[i] = Math.max(out.max[i], bb.max[i]) }
    }
    return out
  } catch (err) {
    console.error('groupWorldBBox failed', err)
    return null
  }
}

// ---------- Handle kinds ----------

export type HandleKind =
  | 'c00' | 'c10' | 'c11' | 'c01' // bottom corners (xSign, ySign)
  | 'ex0' | 'ex1' | 'ey0' | 'ey1' // bottom edge midpoints
  | 'h' // height
  | 'lift' // lift cone
  | 'rz' | 'rx' | 'ry' // rotation arcs
  // Group / multi-selection handles (world-axis-aligned bbox):
  | 'gc00' | 'gc10' | 'gc11' | 'gc01' // combined bbox bottom corners (X & Y scale)
  | 'gh' // combined bbox height (Z scale)

interface HandleDef {
  kind: HandleKind
  local: THREE.Vector3 // node local frame: origin = bbox center, z = 0 at base
  screen: THREE.Vector3 // canvas-relative screen position
}

interface DragBase {
  size: Vec3
  position: Vec3
  rotation: Vec3
  quat: THREE.Quaternion
}

export interface ViewportHandles {
  dispose(): void
}

const HANDLE_GEO = new THREE.SphereGeometry(1, 12, 12)
const CONE_GEO = new THREE.ConeGeometry(1, 2.2, 12).rotateX(Math.PI / 2) // three's cones point +Y; the scene is Z-up
const LINE_GEO = new THREE.BufferGeometry().setFromPoints([
  new THREE.Vector3(0, 0, 0),
  new THREE.Vector3(0, 0, 1),
])

const ARC_COLORS: Record<string, number> = { rz: 0x1e88ff, rx: 0xe8562a, ry: 0x27ae60 }
// Rotation arcs sit OUTSIDE the part: radius = half the bbox diagonal in the arc's plane + this
// many pixels; the grip is in the arc's middle. Lift cone floats this many pixels above the top.
const ARC_MARGIN_PX = 26
const ARC_HALF_SPAN = (24 * Math.PI) / 180
const ARC_WIDTH_PX = 3
const LIFT_OFFSET_PX = 30
// Arc plane bases (ring geometry lives in its own XY plane) and grip angle in that plane.
const ARC_SETUP: Record<'rz' | 'rx' | 'ry', { basis: THREE.Matrix4; angle: number }> = {
  rz: { basis: new THREE.Matrix4(), angle: (225 * Math.PI) / 180 }, // XY plane at z=0, toward −X −Y
  rx: { basis: new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)), angle: (45 * Math.PI) / 180 }, // YZ plane at −X face, back-top (upper left on screen)
  ry: { basis: new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0)), angle: (45 * Math.PI) / 180 }, // XZ plane, right-top
}

export function createHandles(scene: ViewportScene): ViewportHandles {
  const { scene: threeScene, controls, canvas } = scene
  const container = canvas.parentElement as HTMLElement
  const raycaster = new THREE.Raycaster()
  let disposed = false

  const root = new THREE.Group()
  root.name = 'resizeHandles'
  root.renderOrder = 900
  threeScene.add(root)

  const rayPlane = new THREE.Plane()
  const tmpV = new THREE.Vector3()
  const camDirTmp = new THREE.Vector3()

  const arcs = new Map<'rz' | 'rx' | 'ry', THREE.Mesh>()
  const state = {
    nodeId: '' as string,
    mode: '' as '' | 'single' | 'group',
    kind: '' as string,
    started: false,
    hoverKind: '' as string,
    base: null as DragBase | null,
    groupBox: null as GroupBox | null,
    startDoc: null as Doc | null,
    handles: [] as HandleDef[],
    meshes: [] as THREE.Object3D[],
    meshByKind: new Map<string, THREE.Object3D>(),
    line: null as THREE.Line | null,
    startAngle: 0,
    startAngleDeg: 0,
    liftStartZ: 0,
    liftHitZ: 0,
    hStartOffset: 0,
  }

  // ---------- Overlay divs ----------

  const makeLabel = (): HTMLDivElement => {
    const div = document.createElement('div')
    div.style.cssText =
      'position:absolute;pointer-events:none;background:rgba(30,136,255,0.95);color:#fff;' +
      'font:600 11px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:2px 6px;' +
      'border-radius:3px;white-space:nowrap;transform:translate(-50%,-50%);user-select:none;z-index:20;display:none'
    container.appendChild(div)
    return div
  }
  const labelW = makeLabel()
  const labelD = makeLabel()
  const labelH = makeLabel()
  const labelA = makeLabel()
  const labelHover = makeLabel()

  const hideLabel = (label: HTMLDivElement): void => {
    label.style.display = 'none'
  }
  const hideAllLabels = (): void => {
    hideLabel(labelW)
    hideLabel(labelD)
    hideLabel(labelH)
    hideLabel(labelA)
    hideLabel(labelHover)
    labelHover.style.pointerEvents = 'none'
  }

  const showLabelAtScreen = (label: HTMLDivElement, sx: number, sy: number, text: string): void => {
    label.textContent = text
    label.style.display = 'block'
    label.style.left = `${sx}px`
    label.style.top = `${sy}px`
  }

  // Inline number input (click a dimension label to type an exact value).
  const inputDiv = document.createElement('div')
  inputDiv.style.cssText = 'position:absolute;z-index:30;display:none'
  container.appendChild(inputDiv)
  const inputEl = document.createElement('input')
  inputEl.type = 'number'
  inputEl.step = '0.01'
  inputEl.style.cssText =
    'width:74px;font:600 11px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;' +
    'padding:2px 4px;border:1px solid #1e88ff;border-radius:3px;background:#fff;color:#1a202c'
  inputDiv.appendChild(inputEl)
  let inputApply: ((v: number) => void) | null = null

  const openNumberInput = (label: HTMLDivElement, value: number, apply: (v: number) => void): void => {
    inputDiv.style.display = 'block'
    inputDiv.style.left = `${label.offsetLeft - 34}px`
    inputDiv.style.top = `${label.offsetTop + 14}px`
    inputEl.value = String(Math.round(value * 100) / 100)
    inputApply = apply
    inputEl.focus()
    inputEl.select()
  }
  const closeInput = (): void => {
    inputDiv.style.display = 'none'
    inputApply = null
  }
  inputEl.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Enter') {
      const v = parseFloat(inputEl.value)
      if (isFinite(v) && v >= MIN_SIZE && inputApply) inputApply(v)
      closeInput()
    } else if (e.key === 'Escape') {
      closeInput()
    }
  })
  inputEl.addEventListener('blur', closeInput)
  // Stop the global keyboard shortcuts from seeing keys while editing a label.
  const stopKey = (e: KeyboardEvent): void => {
    if (document.activeElement === inputEl) e.stopPropagation()
  }
  window.addEventListener('keydown', stopKey, true)

  // ---------- Node helpers ----------

  const fmt = (v: number): string => v.toFixed(2)

  const getShape = (): { size: Vec3; position: Vec3; rotation: Vec3 } | null => {
    if (!state.nodeId) return null
    const node = useStore.getState().doc.nodes[state.nodeId]
    if (!node || node.type !== 'shape') return null
    return { size: node.size, position: node.transform.position, rotation: node.transform.rotation }
  }

  const applyPatch = (patch: { size?: Vec3; position?: Vec3; rotation?: Vec3 }): void => {
    if (!state.nodeId) return
    const nodePatch: Record<string, unknown> = {}
    if (patch.size) nodePatch.size = patch.size
    const transform: Record<string, Vec3> = {}
    if (patch.position) transform.position = patch.position
    if (patch.rotation) transform.rotation = patch.rotation
    if (Object.keys(transform).length > 0) nodePatch.transform = transform
    useStore.getState().updateNode(state.nodeId, nodePatch as any)
  }

  const captureBase = (): DragBase | null => {
    const s = getShape()
    if (!s) return null
    return {
      size: [...s.size] as Vec3,
      position: [...s.position] as Vec3,
      rotation: [...s.rotation] as Vec3,
      quat: eulerToQuat(s.rotation),
    }
  }

  // ---------- Handle build / layout ----------

  const clearHandles = (): void => {
    for (const m of state.meshes) root.remove(m)
    for (const a of arcs.values()) { root.remove(a); a.geometry.dispose(); (a.material as THREE.Material).dispose() }
    arcs.clear()
    state.meshes = []
    state.handles = []
    state.meshByKind.clear()
    if (state.line) {
      root.remove(state.line)
      state.line = null
    }
  }

  const buildHandles = (): void => {
    clearHandles()
    const s = state.mode === 'group' ? null : getShape()
    if (!s && state.mode !== 'group') return
    const [w, d, h] = s ? s.size : [0, 0, 0]

    const mk = (kind: HandleKind, local: [number, number, number], geo?: THREE.BufferGeometry, color?: number): void => {
      const mesh = new THREE.Mesh(
        geo ?? HANDLE_GEO,
        new THREE.MeshBasicMaterial({ color: color ?? RESIZE_HANDLE_COLOR, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false }),
      )
      mesh.renderOrder = 910
      mesh.userData.handle = { kind, local: new THREE.Vector3(...local) }
      mesh.raycast = () => {} // hit-tested manually by screen distance
      root.add(mesh)
      state.meshes.push(mesh)
    }

    if (s) {
      // Bottom corners.
      mk('c00', [-w / 2, -d / 2, 0])
      mk('c10', [w / 2, -d / 2, 0])
      mk('c11', [w / 2, d / 2, 0])
      mk('c01', [-w / 2, d / 2, 0])
      // Bottom edge midpoints.
      mk('ex0', [0, -d / 2, 0])
      mk('ex1', [0, d / 2, 0])
      mk('ey0', [-w / 2, 0, 0])
      mk('ey1', [w / 2, 0, 0])
      // Height handle: on the top face centre. Lift cone: straight up, a fixed pixel distance above it.
      mk('h', [0, 0, h])
      mk('lift', [0, 0, h], CONE_GEO, 0x222222)
      // Rotation grips sit on arcs outside the part (positions are set per frame in layout()).
      for (const k of ['rz', 'rx', 'ry'] as const) {
        mk(k, [0, 0, 0], HANDLE_GEO, ARC_COLORS[k])
        const arc = new THREE.Mesh(
          new THREE.BufferGeometry(),
          new THREE.MeshBasicMaterial({ color: ARC_COLORS[k], transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthTest: false, depthWrite: false }),
        )
        arc.renderOrder = 905
        arc.raycast = () => {}
        arc.userData.r = -1
        root.add(arc)
        arcs.set(k, arc)
      }
    }

    if (state.mode === 'group' && state.groupBox) {
      // Group / multi-selection: handles live in WORLD space on the combined
      // axis-aligned bbox. Only corner + height handles are shown — rotation
      // and lift apply to a single node's local frame and have no equivalent
      // for a multi-node selection.
      const gb = state.groupBox
      const gx0 = gb.min[0], gy0 = gb.min[1], gz0 = gb.min[2]
      const gx1 = gb.max[0], gy1 = gb.max[1], gz1 = gb.max[2]
      mk('gc00', [gx0, gy0, gz0])
      mk('gc10', [gx1, gy0, gz0])
      mk('gc11', [gx1, gy1, gz0])
      mk('gc01', [gx0, gy1, gz0])
      mk('gh', [(gx0 + gx1) / 2, (gy0 + gy1) / 2, gz1])
    }

    // Thin vertical line from the top face up to the height handle.
    const line = new THREE.Line(
      LINE_GEO,
      new THREE.LineBasicMaterial({ color: 0x666666, transparent: true, opacity: 0.8, depthTest: false, depthWrite: false }),
    )
    line.renderOrder = 905
    line.raycast = () => {}
    root.add(line)
    state.line = line
  }

  const rebuild = (): void => {
    buildHandles()
    layout()
  }

  const layout = (): void => {
    // Hide handles + labels while the edge picker is open (they'd cover the edges).
    const picking = !!(window as any).__bf?.debugEdgePick?.()?.active
    root.visible = !picking
    if (picking) { hideAllLabels(); return }
    if (state.nodeId === '' || state.meshes.length === 0) return
    const s = state.mode === 'group' ? null : getShape()
    if (!s && state.mode !== 'group') return
    const q = s ? (state.base?.quat ?? eulerToQuat(s.rotation)) : new THREE.Quaternion()
    const p = s ? (state.base?.position ?? s.position) : [0, 0, 0]

    const rect = canvas.getBoundingClientRect()
    if (rect.height < 2) return
    const target = new THREE.Vector3(p[0], p[1], p[2])
    const activeCam = controls.object as THREE.Camera
    const camDist = activeCam.position.distanceTo(target)
    // Perspective: project via the vertical fov; ortho: worldPerPixel from the frustum.
    let worldPerPixel: number
    if (activeCam instanceof THREE.PerspectiveCamera) {
      worldPerPixel = (2 * camDist * Math.tan((activeCam.fov * DEG2RAD) / 2)) / rect.height
    } else {
      const ortho = activeCam as THREE.OrthographicCamera
      worldPerPixel = ((ortho.top - ortho.bottom) / 2) / rect.height
    }
    const scale = worldPerPixel * HANDLE_PX

    // Rotation arcs + grips: outside the bbox, sized in pixels so they never crowd the part.
    if (s && state.mode !== 'group') {
      const [w, d, h] = state.base?.size ?? s.size
      const margin = ARC_MARGIN_PX * worldPerPixel, half = (ARC_WIDTH_PX / 2) * worldPerPixel
      const geom: Record<'rz' | 'rx' | 'ry', { center: THREE.Vector3; r: number }> = {
        rz: { center: new THREE.Vector3(0, 0, 0), r: Math.hypot(w, d) / 2 + margin },
        rx: { center: new THREE.Vector3(-w / 2, 0, h / 2), r: Math.hypot(d, h) / 2 + margin },
        ry: { center: new THREE.Vector3(0, -d / 2, h / 2), r: Math.hypot(w, h) / 2 + margin },
      }
      for (const k of ['rz', 'rx', 'ry'] as const) {
        const { center, r } = geom[k]
        const { basis, angle } = ARC_SETUP[k]
        const grip = new THREE.Vector3(r * Math.cos(angle), r * Math.sin(angle), 0).applyMatrix4(basis).add(center)
        const gm = state.meshByKind.get(k) ?? state.meshes.find((m) => m.userData.handle.kind === k)
        if (gm) gm.userData.handle.local.copy(grip)
        const arc = arcs.get(k)
        if (!arc) continue
        if (Math.abs(arc.userData.r - r) > 0.01 * r || Math.abs((arc.userData.half ?? 0) - half) > 0.05 * half) {
          arc.geometry.dispose()
          arc.geometry = new THREE.RingGeometry(r - half, r + half, 24, 1, angle - ARC_HALF_SPAN, 2 * ARC_HALF_SPAN)
          arc.userData.r = r
          arc.userData.half = half
        }
        const qb = new THREE.Quaternion().setFromRotationMatrix(basis)
        arc.quaternion.copy(q).multiply(qb)
        arc.position.copy(center).applyQuaternion(q).add(new THREE.Vector3(p[0], p[1], p[2]))
      }
    }

    state.handles = []
    state.meshByKind.clear()
    for (const mesh of state.meshes) {
      const hd = mesh.userData.handle as { kind: HandleKind; local: THREE.Vector3 }
      // Group handles are already in world space; single-shape handles are
      // transformed from the node's local frame (rotation + position).
      const world = state.mode === 'group'
        ? new THREE.Vector3(hd.local.x, hd.local.y, hd.local.z)
        : new THREE.Vector3(hd.local.x, hd.local.y, hd.local.z).applyQuaternion(q).add(new THREE.Vector3(p[0], p[1], p[2]))
      if (hd.kind === 'lift' && state.mode !== 'group') {
        world.add(new THREE.Vector3(0, 0, LIFT_OFFSET_PX * worldPerPixel).applyQuaternion(q))
        mesh.quaternion.copy(q)
      }
      mesh.position.copy(world)
      mesh.scale.setScalar(isResizeKind(hd.kind) ? (scale * RESIZE_HANDLE_PX) / HANDLE_PX : scale)
      state.meshByKind.set(hd.kind, mesh)
      // Explicit projection (world -> view -> clip) using the same matrices the
      // drag ray inverts, so handle screen positions and pointer->world mapping
      // are guaranteed consistent.
      activeCam.updateMatrixWorld(true)
      const clip4 = new THREE.Vector4(world.x, world.y, world.z, 1)
        .applyMatrix4(activeCam.matrixWorldInverse)
        .applyMatrix4(activeCam.projectionMatrix)
      if (clip4.w <= 0) continue // behind camera
      const ndcX = clip4.x / clip4.w
      const ndcY = clip4.y / clip4.w
      if (!isFinite(ndcX) || !isFinite(ndcY)) continue
      state.handles.push({
        kind: hd.kind,
        local: hd.local.clone(),
        screen: new THREE.Vector3(((ndcX + 1) / 2) * rect.width, ((1 - ndcY) / 2) * rect.height, 0),
      })
    }

    // Vertical line from top center to the height handle.
    if (state.line && s) {
      const size = state.base?.size ?? s.size
      const lineStart = new THREE.Vector3(0, 0, size[2]).applyQuaternion(q)
      lineStart.x += p[0]; lineStart.y += p[1]; lineStart.z += p[2]
      const lineEnd = new THREE.Vector3(0, 0, size[2] + 0.5).applyQuaternion(q)
      lineEnd.x += p[0]; lineEnd.y += p[1]; lineEnd.z += p[2]
      state.line.position.copy(lineStart)
      state.line.scale.set(1, 0.5, 1)
    }
  }

  // ---------- Hit testing (screen distance; takes priority over meshes) ----------

  const pointerToScreen = (e: PointerEvent): [number, number] => {
    const rect = canvas.getBoundingClientRect()
    return [e.clientX - rect.left, e.clientY - rect.top]
  }

  const hitTest = (e: PointerEvent): HandleDef | null => {
    if (state.handles.length === 0) return null
    const [mx, my] = pointerToScreen(e)
    let best: HandleDef | null = null
    let bestDist = HIT_RADIUS_PX
    for (const hd of state.handles) {
      const dist = Math.hypot(hd.screen.x - mx, hd.screen.y - my)
      if (dist < bestDist) {
        bestDist = dist
        best = hd
      }
    }
    return best
  }

  const setMeshColor = (kind: HandleKind, color: number): void => {
    const mesh = state.meshes.find((m) => m.userData.handle.kind === kind) as THREE.Mesh | undefined
    if (mesh) {
      const mat = mesh.material as THREE.MeshBasicMaterial
      mat.color.setHex(color)
    }
    const arc = arcs.get(kind as 'rz' | 'rx' | 'ry')
    if (arc) (arc.material as THREE.MeshBasicMaterial).color.setHex(color)
  }

  // ---------- Hover ----------

  const showHoverLabel = (kind: HandleKind, sx: number, sy: number): void => {
    if (state.mode === 'group' && state.groupBox) {
      const gb = state.groupBox
      const w = gb.max[0] - gb.min[0]
      const d = gb.max[1] - gb.min[1]
      const h = gb.max[2] - gb.min[2]
      const text = kind === 'gh' ? `H ${fmt(h)}` : `W ${fmt(w)} · D ${fmt(d)}`
      showLabelAtScreen(labelHover, sx + LABEL_OFFSET_PX, sy - LABEL_OFFSET_PX, text)
      labelHover.style.pointerEvents = 'auto'
      return
    }
    const s = getShape()
    if (!s) return
    const [w, d, h] = s.size
    let text = ''
    switch (kind) {
      case 'c00': case 'c10': case 'c11': case 'c01':
      case 'ex0': case 'ex1': case 'ey0': case 'ey1':
        text = `W ${fmt(w)} · D ${fmt(d)}`
        break
      case 'h':
      case 'lift':
        text = `H ${fmt(h)}`
        break
      case 'rz': case 'rx': case 'ry': {
        const idx = kind === 'rz' ? 2 : kind === 'rx' ? 0 : 1
        text = `${kind.toUpperCase()} ${fmt(s.rotation[idx])}°`
        break
      }
    }
    if (!text) return
    showLabelAtScreen(labelHover, sx + LABEL_OFFSET_PX, sy - LABEL_OFFSET_PX, text)
    labelHover.style.pointerEvents = 'auto'
    labelHover.onclick = (ev) => {
      ev.stopPropagation()
      const value = parseFloat(text.replace(/[^\d.-]/g, '')) || 0
      openNumberInput(labelHover, value, (v) => {
        // Apply the exact typed value (no snap, min clamped).
        if (!state.nodeId) return
        if (kind === 'h' || kind === 'lift') {
          if (kind === 'h') applyPatch({ size: [s.size[0], s.size[1], Math.max(MIN_SIZE, v)] })
          else applyPatch({ position: [s.position[0], s.position[1], v] })
        } else {
          applyPatch({ size: [Math.max(MIN_SIZE, v), s.size[1], s.size[2]] })
        }
      })
    }
  }

  const onHoverMove = (e: PointerEvent): void => {
    if (state.started || state.nodeId === '') return
    const hit = hitTest(e)
    const kind = hit ? hit.kind : ''
    if (kind !== state.hoverKind) {
      if (state.hoverKind) setMeshColor(state.hoverKind as HandleKind, meshBaseColor(state.hoverKind))
      state.hoverKind = kind
      if (kind) {
        setMeshColor(kind as HandleKind, new THREE.Color(THEME.selection).getHex())
        showHoverLabel(kind, hit!.screen.x, hit!.screen.y)
      } else {
        hideLabel(labelHover)
      }
      canvas.style.cursor = kind ? 'move' : ''
      scene.requestRender()
    }
  }

  const meshBaseColor = (kind: string): number => {
    if (kind === 'lift') return 0x222222
    if (kind === 'rz' || kind === 'rx' || kind === 'ry') return ARC_COLORS[kind] ?? 0xffffff
    if (kind.startsWith('gc') || kind === 'gh') return new THREE.Color(THEME.selection).getHex()
    return RESIZE_HANDLE_COLOR
  }

  // ---------- Drag planes / projections ----------

  const rayToPlanePoint = (e: PointerEvent, origin: THREE.Vector3, normal: THREE.Vector3): THREE.Vector3 | null => {
    const rect = canvas.getBoundingClientRect()
    // e.clientX/Y are page-relative; rect.left/top are also page-relative,
    // so subtract them to get canvas-relative coordinates (the canvas sits
    // inside the viewport container, offset from the page origin).
    const px = ((e.clientX - rect.left) / rect.width) * 2 - 1
    const py = -((e.clientY - rect.top) / rect.height) * 2 + 1
    const activeCam = controls.object as THREE.Camera
    // Ensure the camera's world matrix is current.
    activeCam.updateMatrixWorld(true)
    // Explicit inverse-projection consistent with Vector3.project(): the origin
    // comes from matrixWorld (same source project() inverts via matrixWorldInverse),
    // and the direction is the NDC point unprojected through projectionMatrixInverse
    // then matrixWorld. This guarantees the drag ray matches the handle positions
    // computed by layout() (which uses project()).
    const camPos = new THREE.Vector3().setFromMatrixPosition(activeCam.matrixWorld)
    const unproj = new THREE.Vector4(px, py, 0.5, 1)
      .applyMatrix4(activeCam.projectionMatrixInverse)
      .applyMatrix4(activeCam.matrixWorld)
    const worldPoint = new THREE.Vector3(unproj.x / unproj.w, unproj.y / unproj.w, unproj.z / unproj.w)
    raycaster.ray.origin.copy(camPos)
    raycaster.ray.direction.copy(worldPoint.sub(camPos).normalize())
    rayPlane.setFromNormalAndCoplanarPoint(normal, origin)
    const hit = new THREE.Vector3()
    return raycaster.ray.intersectPlane(rayPlane, hit) ? hit : null
  }

  const toLocalXY = (e: PointerEvent, base: DragBase): [number, number] | null => {
    const p = rayToPlanePoint(e, new THREE.Vector3(base.position[0], base.position[1], base.position[2]), new THREE.Vector3(0, 0, 1))
    if (!p) return null
    const local = p.clone().sub(new THREE.Vector3(base.position[0], base.position[1], base.position[2]))
    local.applyQuaternion(base.quat.clone().invert())
    return [local.x, local.y]
  }

  const localPointFor = (kind: string, base: DragBase): [number, number] => {
    const hw = base.size[0] / 2
    const hd = base.size[1] / 2
    switch (kind) {
      case 'c00': return [-hw, -hd]
      case 'c10': return [hw, -hd]
      case 'c11': return [hw, hd]
      case 'c01': return [-hw, hd]
      case 'ex0': return [0, -hd]
      case 'ex1': return [0, hd]
      case 'ey0': return [-hw, 0]
      case 'ey1': return [hw, 0]
      default: return [0, 0]
    }
  }

  // Vertical drag plane for height / lift: contains world Z and FACES the camera (normal = the
  // camera's horizontal viewing direction). The old normal (Z × viewDir) put the plane edge-on to
  // the camera, so rays hit it at grazing angles → inverted, exaggerated height drags.
  const heightPlaneNormal = (_base: DragBase): THREE.Vector3 => {
    scene.camera.getWorldDirection(camDirTmp)
    const n = new THREE.Vector3(camDirTmp.x, camDirTmp.y, 0)
    if (n.lengthSq() < 1e-6) {
      // looking straight down: use the camera's screen-up direction projected on XY
      n.set(0, 1, 0).applyQuaternion(scene.camera.quaternion)
      n.z = 0
      if (n.lengthSq() < 1e-6) n.set(0, 1, 0)
    }
    return n.normalize()
  }

  /** Signed angle of v around `axis`, measured in the plane perpendicular to it (right-handed).
   *  (atan2(v.y, v.x) only works for the Z axis — for X/Y rotations it never changed.) */
  const angleAround = (axis: THREE.Vector3, v: THREE.Vector3): number => {
    const ref = Math.abs(axis.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0)
    const u = ref.sub(axis.clone().multiplyScalar(ref.dot(axis))).normalize()
    const w = new THREE.Vector3().crossVectors(axis, u)
    return Math.atan2(v.dot(w), v.dot(u))
  }

  const rotationAxisWorld = (kind: string, base: DragBase): THREE.Vector3 => {
    const a = kind === 'rx' ? new THREE.Vector3(1, 0, 0) : kind === 'ry' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1)
    return a.applyQuaternion(base.quat).normalize()
  }

  // ---------- Group / multi-selection drag (live scaleSelected) ----------

  const updateGroupDrag = (e: PointerEvent): void => {
    if (state.mode !== 'group' || !state.groupBox || !state.startDoc) return
    const kind = state.kind
    if (kind === 'gh' || kind.startsWith('gc')) {
      const cursor = kind === 'gh'
        ? rayToPlanePoint(e, new THREE.Vector3(state.groupBox.min[0], state.groupBox.min[1], state.groupBox.min[2]), new THREE.Vector3(0, 0, 1))
        : rayToPlanePoint(e, new THREE.Vector3(0, 0, state.groupBox.min[2]), new THREE.Vector3(0, 0, 1))
      if (!cursor) return
      const settings = useStore.getState().doc.settings
      const step = settings.snapEnabled ? settings.gridStep : 0
      const { factor, pivot } = groupResizeFactor(kind as GroupHandleKind, state.groupBox, { x: cursor.x, y: cursor.y, z: cursor.z }, step, e.shiftKey)
      // Live update: restore the drag-start snapshot (interacting is true, so
      // this pushes no history) and apply the cumulative scale factor about
      // the fixed pivot.
      useStore.setState({ doc: state.startDoc })
      useStore.getState().scaleSelected(factor, pivot)
      const gb = state.groupBox
      const liveW = (gb.max[0] - gb.min[0]) * factor[0]
      const liveD = (gb.max[1] - gb.min[1]) * factor[1]
      const liveH = (gb.max[2] - gb.min[2]) * factor[2]
      liveLabels(e.clientX - canvas.getBoundingClientRect().left, e.clientY - canvas.getBoundingClientRect().top, liveW, liveD, liveH, kind === 'gh')
      layout()
      scene.requestRender()
    }
  }

  // ---------- Drag start / move / end ----------

  const startDrag = (kind: HandleKind, e: PointerEvent): void => {
    state.kind = kind
    state.started = true
    hideAllLabels()

    if (state.mode === 'group') {
      if (kind === 'gh' || kind.startsWith('gc')) {
        state.startDoc = useStore.getState().doc
        useStore.getState().beginInteraction()
        controls.enabled = false
      }
      return
    }

    const base = captureBase()
    if (!base) return
    state.base = base

    if (kind === 'rz' || kind === 'rx' || kind === 'ry') {
      const axisWorld = rotationAxisWorld(kind, base)
      const center = new THREE.Vector3(base.position[0], base.position[1], base.position[2] + base.size[2] / 2)
      const p = rayToPlanePoint(e, center, axisWorld)
      if (p) state.startAngle = angleAround(axisWorld, p.clone().sub(center))
      state.startAngleDeg = base.rotation[kind === 'rz' ? 2 : kind === 'rx' ? 0 : 1]
    } else if (kind === 'lift') {
      const p = rayToPlanePoint(e, new THREE.Vector3(base.position[0], base.position[1], base.position[2]), heightPlaneNormal(base))
      state.liftStartZ = base.position[2]
      state.liftHitZ = p ? p.z : base.position[2]
    } else if (kind === 'h') {
      const n = heightPlaneNormal(base)
      const hWorld = new THREE.Vector3(0, 0, base.size[2]).applyQuaternion(base.quat)
      hWorld.x += base.position[0]; hWorld.y += base.position[1]; hWorld.z += base.position[2]
      const p = rayToPlanePoint(e, hWorld, n)
      state.hStartOffset = p ? p.z - hWorld.z : 0
    }

    useStore.getState().beginInteraction()
    controls.enabled = false
  }

  const liveLabels = (mx: number, my: number, w: number, d: number, h: number, showH: boolean): void => {
    showLabelAtScreen(labelW, mx + 28, my + 12, `W ${fmt(w)}`)
    showLabelAtScreen(labelD, mx - 28, my + 12, `D ${fmt(d)}`)
    if (showH) showLabelAtScreen(labelH, mx + 28, my - 12, `H ${fmt(h)}`)
  }

  const updateDrag = (e: PointerEvent): void => {
    if (state.mode === 'group') {
      updateGroupDrag(e)
      return
    }
    const base = state.base
    if (!base || !state.started) return
    const kind = state.kind
    const settings = useStore.getState().doc.settings
    const step = settings.snapEnabled ? settings.gridStep : 0
    const rotateStep = settings.snapEnabled ? settings.rotateStep : 0
    const rect = canvas.getBoundingClientRect()
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top

    // ---- Rotation arcs ----
    if (kind === 'rz' || kind === 'rx' || kind === 'ry') {
      const axisWorld = rotationAxisWorld(kind, base)
      const center = new THREE.Vector3(base.position[0], base.position[1], base.position[2] + base.size[2] / 2)
      const p = rayToPlanePoint(e, center, axisWorld)
      if (!p) return
      let deltaDeg = ((angleAround(axisWorld, p.clone().sub(center)) - state.startAngle) / DEG2RAD + 540) % 360 - 180
      if (e.shiftKey) {
        deltaDeg = Math.round(deltaDeg) // Shift: 1° steps
      } else if (rotateStep > 0) {
        deltaDeg = Math.round(deltaDeg / rotateStep) * rotateStep
      }
      const idx: 0 | 1 | 2 = kind === 'rz' ? 2 : kind === 'rx' ? 0 : 1
      const rot: Vec3 = [...base.rotation]
      rot[idx] = Math.round((base.rotation[idx] + deltaDeg) * 1e6) / 1e6
      // Rotate about the bbox center: compensate position so the world-space
      // center (local [0,0,h/2]) stays fixed (Tinkercad behavior).
      const t = rotateAboutCenter(
        { position: base.position, rotation: base.rotation },
        base.size,
        rot,
      )
      applyPatch({ position: t.position, rotation: t.rotation })
      const arc = state.handles.find((h) => h.kind === kind)
      showLabelAtScreen(labelA, (arc ? arc.screen.x : mx) + 22, (arc ? arc.screen.y : my) - 14, `${Math.round(rot[idx])}°`)
      return
    }

    // ---- Lift (Z position) ----
    if (kind === 'lift') {
      const p = rayToPlanePoint(e, new THREE.Vector3(base.position[0], base.position[1], base.position[2]), heightPlaneNormal(base))
      if (!p) return
      let z = state.liftStartZ + (p.z - state.liftHitZ)
      if (step > 0) z = snapValue(z, step, true)
      applyPatch({ position: [base.position[0], base.position[1], z] })
      liveLabels(mx, my, base.size[0], base.size[1], base.size[2], true)
      return
    }

    // ---- Height (base stays, H changes) ----
    if (kind === 'h') {
      const n = heightPlaneNormal(base)
      const hWorld = new THREE.Vector3(0, 0, base.size[2]).applyQuaternion(base.quat)
      hWorld.x += base.position[0]; hWorld.y += base.position[1]; hWorld.z += base.position[2]
      const p = rayToPlanePoint(e, hWorld, n)
      if (!p) return
      const proj = p.z - hWorld.z
      let h = base.size[2] + (proj - state.hStartOffset)
      if (step > 0) h = snapValue(h, step, true)
      if (h < MIN_SIZE) h = MIN_SIZE
      applyPatch({ size: [base.size[0], base.size[1], h], position: base.position })
      liveLabels(mx, my, base.size[0], base.size[1], h, true)
      return
    }

    // ---- Resize (corners + edges) ----
    const localNew = toLocalXY(e, base)
    if (!localNew) return
    const [origX, origY] = localPointFor(kind, base)
    const isCorner = kind.startsWith('c')
    // The opposite corner/edge midpoint that stays fixed in world space.
    const localFixed: [number, number] = isCorner ? [-origX, -origY] : [origX, origY]

    // Raw local drag offset (used only for Shift uniform-scale mode).
    let lx = localNew[0] - origX
    let ly = localNew[1] - origY

    if (isCorner) {
      // Corner: opposite corner fixed in world; origin moves by (localNew−orig).
      // Snap the SIZE (distance from the fixed corner), then place the dragged
      // corner at exactly that snapped distance from the fixed corner. The
      // origin shift is derived from that same snapped value, so the opposite
      // corner stays fixed within grid precision.
      let size: Vec3 = [base.size[0], base.size[1], base.size[2]]
      let pos: Vec3 = [base.position[0], base.position[1], base.position[2]]

      if (e.shiftKey) {
        // Shift: uniform scale of W, D and H (no grid snapping for this mode).
        const f = Math.max(MIN_SIZE / Math.max(base.size[0], base.size[1]), Math.max(Math.abs(localNew[0] - localFixed[0]) / base.size[0], Math.abs(localNew[1] - localFixed[1]) / base.size[1]))
        size = [
          Math.max(MIN_SIZE, base.size[0] * f),
          Math.max(MIN_SIZE, base.size[1] * f),
          Math.max(MIN_SIZE, base.size[2] * f),
        ]
        const fx = localFixed[0] + Math.sign(origX) * size[0]
        const fy = localFixed[1] + Math.sign(origY) * size[1]
        const shift = new THREE.Vector3((fx - origX) / 2, (fy - origY) / 2, 0).applyQuaternion(base.quat)
        pos = [base.position[0] + shift.x, base.position[1] + shift.y, base.position[2]]
      } else {
        const sx = origX < 0 ? -1 : 1
        const sy = origY < 0 ? -1 : 1
        let sw = Math.abs(localNew[0] - localFixed[0])
        let sd = Math.abs(localNew[1] - localFixed[1])
        if (step > 0) {
          sw = Math.max(MIN_SIZE, snapValue(sw, step, true))
          sd = Math.max(MIN_SIZE, snapValue(sd, step, true))
        } else {
          sw = Math.max(MIN_SIZE, sw)
          sd = Math.max(MIN_SIZE, sd)
        }
        size[0] = sw
        size[1] = sd
        const localFinalX = localFixed[0] + sx * sw
        const localFinalY = localFixed[1] + sy * sd
        const shift = new THREE.Vector3((localFinalX - origX) / 2, (localFinalY - origY) / 2, 0).applyQuaternion(base.quat)
        pos = [base.position[0] + shift.x, base.position[1] + shift.y, base.position[2]]
      }
      pos[0] = Math.round(pos[0] * 1e6) / 1e6
      pos[1] = Math.round(pos[1] * 1e6) / 1e6

      applyPatch({ size, position: pos })
      liveLabels(mx, my, size[0], size[1], size[2], false)
      return
    }

    // ---- Edge midpoint: only one dimension changes; opposite edge fixed. ----
    const axis: 0 | 1 = kind === 'ex0' || kind === 'ex1' ? 1 : 0
    const orig: [number, number] = [origX, origY]
    const fixedE: [number, number] = [-origX, -origY]
    const size: Vec3 = [base.size[0], base.size[1], base.size[2]]
    let s1 = Math.abs(localNew[axis] - fixedE[axis])
    if (step > 0) s1 = snapValue(s1, step, true)
    size[axis] = Math.max(MIN_SIZE, s1)
    const centerLocal: [number, number] = [0, 0]
    centerLocal[axis] = fixedE[axis] + Math.sign(orig[axis]) * size[axis] / 2
    const shift = new THREE.Vector3(centerLocal[0], centerLocal[1], 0).applyQuaternion(base.quat)
    let pos: Vec3 = [base.position[0] + shift.x, base.position[1] + shift.y, base.position[2]]
    pos[0] = Math.round(pos[0] * 1e6) / 1e6
    pos[1] = Math.round(pos[1] * 1e6) / 1e6

    applyPatch({ size, position: pos })
    liveLabels(mx, my, size[0], size[1], size[2], false)
  }

  const endDrag = (): void => {
    if (!state.started) return
    const wasGroup = state.mode === 'group'
    state.started = false
    state.kind = ''
    state.base = null
    state.startDoc = null
    hideAllLabels()
    if (state.hoverKind) {
      setMeshColor(state.hoverKind as HandleKind, meshBaseColor(state.hoverKind))
      state.hoverKind = ''
    }
    useStore.getState().endInteraction()
    controls.enabled = true
    // The doc may have changed mid-drag (scaleSelected); refresh the group
    // bbox so the handles sit on the new geometry.
    if (wasGroup) applySelection()
  }

  // ---------- Events ----------

  // Registered with capture=true so it runs before selection.ts's pointerdown
  // (handles always take priority over mesh picking / marquee).
  const onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 || state.nodeId === '' || state.started) return
    if (isCameraDrag(e)) return // Ctrl-drag = camera
    // Yield to the Workplane tool (W): while it is active, face clicks set a
    // custom workplane instead of dragging handles.
    if ((window as any).__bf?.debugWorkplane?.()?.active) return
    // Yield to the Sketch tool (S): clicks draw profiles, not handle drags.
    if ((window as any).__bf?.debugSketch?.()?.active) return
    // Yield to the edge-pick tool: while picking fillet edges, pointer events
    // belong to the edge lines, not the resize/rotate handles.
    if ((window as any).__bf?.debugEdgePick?.()?.active) return
    const hit = hitTest(e)
    if (!hit) return
    e.stopImmediatePropagation()
    e.preventDefault()
    startDrag(hit.kind, e)
    layout()
  }

  const onPointerMoveGlobal = (e: PointerEvent): void => {
    if (state.started) {
      updateDrag(e)
      layout()
      scene.requestRender()
    } else {
      onHoverMove(e)
    }
  }

  canvas.addEventListener('pointerdown', onPointerDown, true)
  canvas.addEventListener('pointermove', onPointerMoveGlobal)
  window.addEventListener('pointerup', endDrag)

  // Keep handles glued to the node while the camera orbits or the doc updates.
  scene.onRenderNeeded(layout)

  // ---------- Selection tracking ----------

  const applySelection = (): void => {
    const state0 = useStore.getState()
    const sel = state0.selection
    // While the edge-pick tool is active, the resize/rotate handles are
    // suspended (they yield to edge clicking, like the workplane tool).
    if ((window as any).__bf?.debugEdgePick?.()?.active) {
      if (state.nodeId !== '' || state.meshes.length > 0) {
        state.nodeId = ''
        state.mode = ''
        state.base = null
        state.startDoc = null
        state.started = false
        state.hoverKind = ''
        state.groupBox = null
        hideAllLabels()
        clearHandles()
        scene.requestRender()
      }
      return
    }
    let target = ''
    let mode: '' | 'single' | 'group' = ''
    if (sel.length === 1) {
      const node = state0.doc.nodes[sel[0]]
      if (node && !node.locked) {
        if (node.type === 'shape') {
          target = node.id
          mode = 'single'
        } else if (node.type === 'group') {
          target = node.id
          mode = 'group'
        }
      }
    } else if (sel.length >= 2) {
      // Multi-selection: combined bbox handles.
      target = sel.join(',')
      mode = 'group'
    }
    if (target === state.nodeId && mode === state.mode) {
      // Same target (doc may have updated mid-drag): refresh geometry only if
      // not actively dragging — dragging owns the base transform / bbox.
      if (target && !state.started) rebuild()
      layout()
      return
    }
    state.nodeId = target
    state.mode = mode
    state.base = null
    state.startDoc = null
    state.started = false
    state.hoverKind = ''
    state.groupBox = null
    hideAllLabels()
    if (target && mode === 'group') {
      // Compute the combined world bbox (for a single GroupNode this is its
      // evaluated geometry; for multi-select it is the union of all nodes).
      const ids = target.split(',')
      state.groupBox = groupWorldBBox(state0.doc, ids)
      if (!state.groupBox) {
        // Empty geometry (e.g. group of only holes): no handles.
        state.nodeId = ''
        state.mode = ''
        clearHandles()
        scene.requestRender()
        return
      }
    }
    if (target) rebuild()
    else clearHandles()
    scene.requestRender()
  }

  const unsub = useStore.subscribe(applySelection)
  applySelection()

  // ---------- Debug hook for e2e ----------

  const debugHandles = (): Array<{ kind: string; x: number; y: number; world?: [number, number, number] }> =>
    state.handles.map((h) => {
      const mesh = state.meshByKind.get(h.kind)
      return {
        kind: h.kind,
        x: Math.round(h.screen.x * 100) / 100,
        y: Math.round(h.screen.y * 100) / 100,
        world: mesh
          ? [Math.round(mesh.position.x * 100) / 100, Math.round(mesh.position.y * 100) / 100, Math.round(mesh.position.z * 100) / 100]
          : undefined,
      }
    })
  ;(window as any).__bf = (window as any).__bf ?? {}
  ;(window as any).__bf.debugHandles = debugHandles
  // Debug: expose camera state + a local-frame projection probe for e2e.
  ;(window as any).__bf.debugCamera = (): { pos: [number, number, number]; up: [number, number, number]; target: [number, number, number]; fov: number; isOrtho: boolean } => {
    const active = controls.object as THREE.Camera
    const p = active.position
    const up = active.up
    const fov = active instanceof THREE.PerspectiveCamera ? active.fov : 0
    return { pos: [p.x, p.y, p.z], up: [up.x, up.y, up.z], target: [controls.target.x, controls.target.y, controls.target.z], fov, isOrtho: active instanceof THREE.OrthographicCamera }
  }
  // Debug probe: replicate toLocalXY for a given screen point and base.
  ;(window as any).__bf.debugLocalXY = (screenX: number, screenY: number, base: { size: number[]; position: number[]; rotation: number[] }): { world: [number, number, number] | null; local: [number, number] | null } => {
    // screenX/screenY are canvas-relative (matching debugHandles output).
    const rect = canvas.getBoundingClientRect()
    const px = (screenX / rect.width) * 2 - 1
    const py = -(screenY / rect.height) * 2 + 1
    const rc = new THREE.Raycaster()
    rc.setFromCamera(new THREE.Vector2(px, py), controls.object as THREE.Camera)
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -base.position[2])
    const hit = new THREE.Vector3()
    const hitOk = rc.ray.intersectPlane(plane, hit)
    if (!hitOk) return { world: null, local: null }
    const q = eulerToQuat(base.rotation as Vec3)
    const local = hit.clone().sub(new THREE.Vector3(base.position[0], base.position[1], base.position[2]))
    local.applyQuaternion(q.clone().invert())
    return { world: [hit.x, hit.y, hit.z], local: [local.x, local.y] }
  }
  // Debug: project a world point to canvas-relative screen coords with the live camera.
  ;(window as any).__bf.debugProject = (wx: number, wy: number, wz: number): [number, number] | null => {
    const rect = canvas.getBoundingClientRect()
    const v = new THREE.Vector3(wx, wy, wz).project(controls.object as THREE.Camera)
    if (!isFinite(v.x) || !isFinite(v.y)) return null
    return [((v.x + 1) / 2) * rect.width, ((1 - v.y) / 2) * rect.height]
  }
  // Debug: expose the camera's ray for a canvas-relative screen point (no offset subtraction).
  ;(window as any).__bf.debugRay = (sx: number, sy: number): { origin: [number, number, number]; dir: [number, number, number] } => {
    // sx/sy are canvas-relative.
    const rect = canvas.getBoundingClientRect()
    const px = (sx / rect.width) * 2 - 1
    const py = -(sy / rect.height) * 2 + 1
    const rc = new THREE.Raycaster()
    rc.setFromCamera(new THREE.Vector2(px, py), controls.object as THREE.Camera)
    return {
      origin: [rc.ray.origin.x, rc.ray.origin.y, rc.ray.origin.z],
      dir: [rc.ray.direction.x, rc.ray.direction.y, rc.ray.direction.z],
    }
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    unsub()
    canvas.removeEventListener('pointerdown', onPointerDown, true)
    canvas.removeEventListener('pointermove', onPointerMoveGlobal)
    window.removeEventListener('pointerup', endDrag)
    window.removeEventListener('keydown', stopKey, true)
    clearHandles()
    root.removeFromParent()
    if ((window as any).__bf?.debugHandles) delete (window as any).__bf.debugHandles
  }

  return { dispose }
}
