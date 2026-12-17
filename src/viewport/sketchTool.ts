// CanCAD viewport — Sketch tool (toolbar button / S key).
//
// Draws 2D profiles on the ACTIVE workplane (the default XY plane at z=0, or
// the custom plane set with the Workplane tool) and finishes by creating a
// PARAMETRIC sketch node: kind 'sketch' with a SketchSpec (profiles + height)
// stored in the document — never a baked mesh. The node's transform is the
// workplane placement (position = plane origin, rotation = eulerForNormal),
// and profile coordinates are plane-local mm relative to that origin, so the
// solid sits exactly where it was drawn (see evaluate.ts buildLocalSolid).
//
// Sub-tools (keys while active): Polyline (L — click points, double-click
// closes the ring), Rectangle (R — two clicks), Circle (C — centre click then
// radius click). Points snap to the grid per the Snap setting. Esc cancels the
// in-progress stroke (or the tool when nothing is in progress); Enter /
// Finish creates the node and deactivates. Completed strokes render as blue
// lines on the plane; the rubber band and hover crosshair are orange.
import * as THREE from 'three'
import { isCameraDrag } from './scene'
import { useStore } from '../model/store'
import { eulerForNormal, type WorkplaneFrame } from './workplaneMath'
import { circleRing, closeRing } from '../geometry/sketch'
import { uvToWorld, worldToUV, snapVal, primsLocalBBox, finalizeStrokes } from './sketchMath'
import type { SketchPrim, SketchPt, Vec3 } from '../model/types'
import type { ViewportScene } from './scene'

export type SketchSubTool = 'polyline' | 'rect' | 'circle'

export interface ViewportSketch {
  setActive(active: boolean): void
  /** Re-entry: load an existing sketch node's profiles into the overlay and edit. */
  edit(id: string, profiles: SketchPrim[], height: number): void
  isActive(): boolean
  dispose(): void
}

const DONE_COLOR = 0x2563eb // committed strokes: blue
const LIVE_COLOR = 0xff8a3c // rubber band / hover crosshair: orange
const DEFAULT_HEIGHT = 5 // mm — the Inspector can edit it afterwards

const r3 = (v: number): number => Math.round(v * 1000) / 1000

export function createSketchTool(scene: ViewportScene, workplane: { getPlane(): WorkplaneFrame }): ViewportSketch {
  const { canvas } = scene
  const container = canvas.parentElement as HTMLElement
  const raycaster = new THREE.Raycaster()
  let disposed = false

  let active = false
  let tool: SketchSubTool = 'polyline'
  let strokes: SketchPrim[] = [] // committed prims (rect / circle / closed polyline)
  let curPts: SketchPt[] = [] // in-progress polyline points (plane-local mm)
  let anchor: SketchPt | null = null // rect first corner / circle centre
  let hover: SketchPt | null = null
  let editingId: string | null = null // re-entry: sketch node being edited (null = new sketch)
  let editingHeight = DEFAULT_HEIGHT

  // ---------- Preview geometry (rebuilt on every state change) ----------
  const previewRoot = new THREE.Group()
  previewRoot.name = 'sketchPreview'
  previewRoot.visible = false
  scene.scene.add(previewRoot)

  const toV3 = (uv: SketchPt): THREE.Vector3 => {
    const w = uvToWorld(workplane.getPlane(), uv[0], uv[1])
    return new THREE.Vector3(w[0], w[1], w[2])
  }

  const mkLine = (pts: THREE.Vector3[], color: number, loop: boolean): void => {
    if (pts.length < 2) return
    const geo = new THREE.BufferGeometry()
    const flat: number[] = []
    for (const p of pts) flat.push(p.x, p.y, p.z)
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(flat), 3))
    const mat = new THREE.LineBasicMaterial({ color, depthTest: false })
    const line = loop ? new THREE.LineLoop(geo, mat) : new THREE.Line(geo, mat)
    line.renderOrder = 952
    line.raycast = () => {}
    previewRoot.add(line)
  }

  const primWorldPoints = (prim: SketchPrim): THREE.Vector3[] => {
    if (prim.type === 'circle') {
      return circleRing(prim.cx, prim.cy, prim.r).map((p) => toV3(p))
    }
    return prim.points.map((p) => toV3(p))
  }

  const clearPreview = (): void => {
    for (const child of [...previewRoot.children]) {
      const l = child as THREE.Mesh
      if (l.geometry) l.geometry.dispose()
      if (l.material) {
        const mats = Array.isArray(l.material) ? l.material : [l.material]
        mats.forEach((m) => m.dispose())
      }
      previewRoot.remove(child)
    }
  }

  const rebuildPreview = (): void => {
    clearPreview()
    // Committed strokes (blue). Every committed polyline is a closed ring
    // (rects and closed polylines only), so all committed prims draw as loops.
    for (const prim of strokes) {
      mkLine(primWorldPoints(prim), DONE_COLOR, true)
    }
    // In-progress polyline: points + rubber band to the hover (orange).
    if (tool === 'polyline' && curPts.length > 0) {
      const pts = curPts.map(toV3)
      mkLine(pts, LIVE_COLOR, false)
      if (hover) mkLine([pts[pts.length - 1], toV3(hover)], LIVE_COLOR, false)
      for (const p of pts) mkDot(p)
    }
    // Rectangle in progress: anchor → hover (orange loop).
    if (tool === 'rect' && anchor && hover) {
      const [x1, y1] = anchor
      const [x2, y2] = hover
      mkLine([toV3([x1, y1]), toV3([x2, y1]), toV3([x2, y2]), toV3([x1, y2])], LIVE_COLOR, true)
    }
    // Circle in progress: centre → hover radius (orange loop + spoke).
    if (tool === 'circle' && anchor && hover) {
      const r = Math.hypot(hover[0] - anchor[0], hover[1] - anchor[1])
      if (r > 1e-9) {
        mkLine(circleRing(anchor[0], anchor[1], r).map(toV3), LIVE_COLOR, true)
        mkLine([toV3(anchor), toV3(hover)], LIVE_COLOR, false)
      }
    }
    // Hover crosshair (orange), aligned with the plane axes.
    if (hover) {
      const frame = workplane.getPlane()
      const { x, y } = axesOf(frame)
      const c = toV3(hover)
      const arm = 2.5
      mkLine([c.clone().addScaledVector(x, -arm), c.clone().addScaledVector(x, arm)], LIVE_COLOR, false)
      mkLine([c.clone().addScaledVector(y, -arm), c.clone().addScaledVector(y, arm)], LIVE_COLOR, false)
    }
    previewRoot.visible = active
  }

  // Small filled square at a point (vertex markers for the in-progress stroke).
  const mkDot = (p: THREE.Vector3): void => {
    const geo = new THREE.BufferGeometry()
    const s = 0.8
    // Two triangles forming a screen-facing-ish square in the plane axes.
    const frame = workplane.getPlane()
    const { x, y } = axesOf(frame)
    const corners = [
      p.clone().addScaledVector(x, -s).addScaledVector(y, -s),
      p.clone().addScaledVector(x, s).addScaledVector(y, -s),
      p.clone().addScaledVector(x, s).addScaledVector(y, s),
      p.clone().addScaledVector(x, -s).addScaledVector(y, s),
    ]
    const pos = new Float32Array([
      corners[0].x, corners[0].y, corners[0].z,
      corners[1].x, corners[1].y, corners[1].z,
      corners[2].x, corners[2].y, corners[2].z,
      corners[0].x, corners[0].y, corners[0].z,
      corners[2].x, corners[2].y, corners[2].z,
      corners[3].x, corners[3].y, corners[3].z,
    ])
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    const mat = new THREE.MeshBasicMaterial({ color: LIVE_COLOR, depthTest: false, side: THREE.DoubleSide })
    const mesh = new THREE.Mesh(geo, mat)
    mesh.renderOrder = 953
    mesh.raycast = () => {}
    previewRoot.add(mesh)
  }

  const axesCache = new Map<string, { x: THREE.Vector3; y: THREE.Vector3 }>()
  const axesOf = (frame: WorkplaneFrame): { x: THREE.Vector3; y: THREE.Vector3 } => {
    const key = `${frame.normal.join(',')}/${frame.xAxis.join(',')}/${frame.origin.join(',')}`
    let a = axesCache.get(key)
    if (!a) {
      const n = new THREE.Vector3(...frame.normal).normalize()
      const x = new THREE.Vector3(...frame.xAxis)
      x.addScaledVector(n, -x.dot(n))
      if (x.lengthSq() < 1e-20) x.set(1, 0, 0).addScaledVector(n, -new THREE.Vector3(1, 0, 0).dot(n))
      x.normalize()
      const y = new THREE.Vector3().crossVectors(n, x).normalize()
      a = { x, y }
      axesCache.set(key, a)
    }
    return a
  }

  // ---------- Plane picking ----------
  const planeOf = (frame: WorkplaneFrame): THREE.Plane => {
    const n = new THREE.Vector3(frame.normal[0], frame.normal[1], frame.normal[2]).normalize()
    const o = new THREE.Vector3(frame.origin[0], frame.origin[1], frame.origin[2])
    return new THREE.Plane().setFromNormalAndCoplanarPoint(n, o)
  }

  const snapUV = (uv: SketchPt): SketchPt => {
    const s = useStore.getState().doc.settings
    if (!s.snapEnabled) return uv
    return [snapVal(uv[0], s.gridStep, true), snapVal(uv[1], s.gridStep, true)]
  }

  const pickUV = (e: PointerEvent): SketchPt | null => {
    const rect = canvas.getBoundingClientRect()
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    )
    raycaster.setFromCamera(ndc, scene.camera)
    const p = new THREE.Vector3()
    const frame = workplane.getPlane()
    if (!raycaster.ray.intersectPlane(planeOf(frame), p)) return null
    return snapUV(worldToUV(frame, p.toArray() as Vec3))
  }

  // ---------- Chip UI (floating bar, top centre) ----------
  const chip = document.createElement('div')
  chip.style.cssText =
    'position:absolute;left:50%;top:12px;transform:translateX(-50%);z-index:30;display:none;' +
    'align-items:center;gap:4px;padding:4px 6px;background:rgba(255,255,255,0.95);border-radius:8px;' +
    "font:600 11px -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;" +
    'box-shadow:0 1px 6px rgba(0,0,0,0.18);user-select:none;'
  container.appendChild(chip)

  const chipBtn = (label: string, title: string, onClick: () => void): HTMLButtonElement => {
    const b = document.createElement('button')
    b.textContent = label
    b.title = title
    b.style.cssText =
      'border:1px solid #dde3ea;border-radius:5px;background:#fff;color:#2d3748;' +
      'font:600 11px inherit;padding:3px 8px;cursor:pointer;'
    b.addEventListener('click', (e) => {
      e.stopPropagation()
      onClick()
    })
    chip.appendChild(b)
    return b
  }

  const setActiveStyle = (b: HTMLButtonElement, on: boolean): void => {
    b.style.background = on ? '#1e88ff' : '#fff'
    b.style.color = on ? '#fff' : '#2d3748'
    b.style.borderColor = on ? '#1e88ff' : '#dde3ea'
  }

  const btnPoly = chipBtn('Polyline (L)', 'Polyline: click points, double-click closes', () => setTool('polyline'))
  const btnRect = chipBtn('Rect (R)', 'Rectangle: two clicks', () => setTool('rect'))
  const btnCircle = chipBtn('Circle (C)', 'Circle: centre, then radius', () => setTool('circle'))
  const sep = document.createElement('div')
  sep.style.cssText = 'width:1px;height:18px;background:#dde3ea;margin:0 2px;'
  chip.appendChild(sep)
  const countSpan = document.createElement('span')
  countSpan.style.cssText = 'color:#4a5568;padding:0 4px;'
  chip.appendChild(countSpan)
  chipBtn('Finish (Enter)', 'Create the sketch node', () => finish())
  chipBtn('Cancel (Esc)', 'Cancel the stroke / tool', () => {
    if (curPts.length > 0 || anchor) cancelStroke()
    else setActive(false)
  })

  const updateChip = (): void => {
    setActiveStyle(btnPoly, tool === 'polyline')
    setActiveStyle(btnRect, tool === 'rect')
    setActiveStyle(btnCircle, tool === 'circle')
    const n = strokes.length + (curPts.length > 0 || anchor ? 1 : 0)
    countSpan.textContent = `${n} profile${n === 1 ? '' : 's'}`
  }

  // ---------- State transitions ----------
  const setTool = (t: SketchSubTool): void => {
    tool = t
    curPts = []
    anchor = null
    updateChip()
    rebuildPreview()
    scene.requestRender()
  }

  const cancelStroke = (): void => {
    curPts = []
    anchor = null
    updateChip()
    rebuildPreview()
    scene.requestRender()
  }

  const finish = (): void => {
    const prims = finalizeStrokes(strokes, curPts)
    const wasEditing = editingId
    const editH = editingHeight
    strokes = []
    curPts = []
    anchor = null
    setActive(false)
    if (prims.length === 0) return
    const bb = primsLocalBBox(prims)
    if (!bb) return
    const frame = workplane.getPlane()
    const w = Math.max(bb.max[0] - bb.min[0], 0.5)
    const h = Math.max(bb.max[1] - bb.min[1], 0.5)
    const rounded = prims.map((p): SketchPrim =>
      p.type === 'circle'
        ? { type: 'circle', cx: r3(p.cx), cy: r3(p.cy), r: r3(p.r) }
        : { type: 'polyline', points: p.points.map((pt): SketchPt => [r3(pt[0]), r3(pt[1])]) },
    )
    if (wasEditing) {
      // Re-entry: replace the spec in place, keep the node's current height.
      useStore.getState().updateNode(wasEditing, {
        sketch: { profiles: rounded, height: editH },
        size: [r3(w), r3(h), editH],
      })
    } else {
      useStore.getState().addShape({
        kind: 'sketch',
        sketch: { profiles: rounded, height: DEFAULT_HEIGHT },
        size: [r3(w), r3(h), DEFAULT_HEIGHT],
        transform: { position: frame.origin, rotation: eulerForNormal(frame.normal, frame.xAxis) },
        name: 'Sketch',
      })
    }
    scene.requestRender()
  }

  // Re-entry: load an existing sketch node's profiles into the overlay as
  // committed strokes; re-finish replaces the spec (see finish()).
  const edit = (id: string, profiles: SketchPrim[], height: number): void => {
    editingId = id
    editingHeight = height
    tool = 'polyline'
    curPts = []
    anchor = null
    setActive(true)
    strokes = JSON.parse(JSON.stringify(profiles)) as SketchPrim[]
    updateChip()
    rebuildPreview()
    scene.requestRender()
  }

  const setActive = (v: boolean): void => {
    active = v
    if (v) {
      // The Workplane tool's capture handlers would eat our clicks; it only
      // needs to be off — the custom plane it set stays active for drawing.
      ;(window as any).__bf.setWorkplaneTool?.(false)
      canvas.style.cursor = 'crosshair'
    } else {
      canvas.style.cursor = ''
      editingId = null
      strokes = []
      curPts = []
      anchor = null
      hover = null
    }
    chip.style.display = v ? 'flex' : 'none'
    previewRoot.visible = v
    updateChip()
    rebuildPreview()
    window.dispatchEvent(new CustomEvent('bf-sketch-active', { detail: { active: v } }))
    scene.requestRender()
  }

  // ---------- Pointer interaction (capture=true, after workplane) ----------
  let downPos: { x: number; y: number } | null = null

  const onPointerDown = (e: PointerEvent): void => {
    if (!active || e.button !== 0) return
    if (isCameraDrag(e)) return
    downPos = { x: e.clientX, y: e.clientY }
    e.stopImmediatePropagation()
    e.preventDefault()
  }

  const onPointerUp = (e: PointerEvent): void => {
    if (!active || e.button !== 0 || !downPos) return
    const wasClick = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) < 4
    downPos = null
    if (!wasClick) return
    e.stopImmediatePropagation()
    e.preventDefault()
    const uv = pickUV(e)
    if (!uv) return
    if (tool === 'polyline') {
      curPts.push(uv)
    } else if (tool === 'rect') {
      if (!anchor) {
        anchor = uv
      } else {
        const [x1, y1] = anchor
        const [x2, y2] = uv
        if (Math.abs(x2 - x1) > 1e-9 && Math.abs(y2 - y1) > 1e-9) {
          strokes.push({ type: 'polyline', points: [[x1, y1], [x2, y1], [x2, y2], [x1, y2]] })
        }
        anchor = null
      }
    } else {
      if (!anchor) {
        anchor = uv
      } else {
        const r = Math.hypot(uv[0] - anchor[0], uv[1] - anchor[1])
        if (r > 1e-6) strokes.push({ type: 'circle', cx: anchor[0], cy: anchor[1], r })
        anchor = null
      }
    }
    updateChip()
    rebuildPreview()
    scene.requestRender()
  }

  const onPointerMove = (e: PointerEvent): void => {
    if (!active) return
    hover = pickUV(e)
    rebuildPreview()
    scene.requestRender()
  }

  const onDblClick = (): void => {
    if (!active || tool !== 'polyline' || curPts.length < 2) return
    const ring = closeRing(curPts)
    if (ring) strokes.push({ type: 'polyline', points: ring })
    curPts = []
    anchor = null
    updateChip()
    rebuildPreview()
    scene.requestRender()
  }

  // ---------- Keyboard (capture phase; wins over the global shortcuts) ----------
  const isEditingTarget = (target: EventTarget | null): boolean => {
    const el = target as HTMLElement | null
    if (!el) return false
    const tag = el.tagName
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (!active || isEditingTarget(e.target)) return
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (curPts.length > 0 || anchor) cancelStroke()
      else setActive(false)
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      finish()
      return
    }
    const k = e.key.toLowerCase()
    if (k === 'l' || k === 'r' || k === 'c') {
      e.preventDefault()
      e.stopPropagation()
      setTool(k === 'l' ? 'polyline' : k === 'r' ? 'rect' : 'circle')
    }
  }

  canvas.addEventListener('pointerdown', onPointerDown, true)
  canvas.addEventListener('pointerup', onPointerUp, true)
  canvas.addEventListener('pointermove', onPointerMove)
  // Double-click while the tool is idle: pick a mesh; if it belongs to a
  // sketch node, re-enter the overlay with that node's profiles pre-loaded.
  const onIdleDblClick = (e: MouseEvent): void => {
    if (active || disposed) return
    const rect = canvas.getBoundingClientRect()
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    )
    raycaster.setFromCamera(ndc, scene.camera)
    const hits = raycaster.intersectObjects(scene.objectsRoot.children, true)
    for (const h of hits) {
      const ud = (h.object as THREE.Object3D).userData as { nodeId?: string } | undefined
      if (!ud || typeof ud.nodeId !== 'string') continue
      const node = useStore.getState().doc.nodes[ud.nodeId] as
        | { id?: string; kind?: string; sketch?: { profiles: SketchPrim[]; height: number } }
        | undefined
      if (node && node.kind === 'sketch' && node.sketch) {
        edit(ud.nodeId, node.sketch.profiles, node.sketch.height ?? DEFAULT_HEIGHT)
        return
      }
    }
  }

  canvas.addEventListener('dblclick', onDblClick)
  canvas.addEventListener('dblclick', onIdleDblClick)
  window.addEventListener('keydown', onKeyDown, true)

  // ---------- Debug hooks (e2e) ----------
  ;(window as any).__bf = (window as any).__bf ?? {}
  ;(window as any).__bf.debugSketch = () => ({
    active,
    tool,
    strokes: strokes.length,
    curPts: curPts.length,
    anchor: anchor !== null,
    editing: editingId,
  })
  // Plane-local (u, v) mm → PAGE coordinates (for page.mouse.click in e2e).
  ;(window as any).__bf.debugSketchScreen = (u: number, v: number): [number, number] | null => {
    const w = uvToWorld(workplane.getPlane(), u, v)
    const rect = canvas.getBoundingClientRect()
    const p = new THREE.Vector3(w[0], w[1], w[2]).project(scene.camera)
    if (!isFinite(p.x) || !isFinite(p.y)) return null
    return [rect.left + ((p.x + 1) / 2) * rect.width, rect.top + ((1 - p.y) / 2) * rect.height]
  }
  ;(window as any).__bf.debugSketchFinish = () => finish()
  // Re-entry helper (e2e): open the first sketch node in the doc for editing.
  ;(window as any).__bf.debugSketchReenter = (): string | null => {
    const nodes = useStore.getState().doc.nodes
    for (const id of Object.keys(nodes)) {
      const n = nodes[id] as { kind?: string; sketch?: { profiles: SketchPrim[]; height: number } } | undefined
      if (n && n.kind === 'sketch' && n.sketch) {
        edit(id, n.sketch.profiles, n.sketch.height ?? DEFAULT_HEIGHT)
        return id
      }
    }
    return null
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    canvas.removeEventListener('pointerdown', onPointerDown, true)
    canvas.removeEventListener('pointerup', onPointerUp, true)
    canvas.removeEventListener('pointermove', onPointerMove)
    canvas.removeEventListener('dblclick', onDblClick)
    canvas.removeEventListener('dblclick', onIdleDblClick)
    window.removeEventListener('keydown', onKeyDown, true)
    chip.remove()
    scene.scene.remove(previewRoot)
    clearPreview()
    delete (window as any).__bf.debugSketch
    delete (window as any).__bf.debugSketchScreen
    delete (window as any).__bf.debugSketchFinish
    delete (window as any).__bf.debugSketchReenter
  }

  updateChip()

  return {
    setActive,
    edit,
    isActive: () => active,
    dispose,
  }
}