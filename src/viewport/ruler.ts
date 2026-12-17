// CanCAD viewport — rulers (Tinkercad-style, on the canvas edges).
// Always-on by default: one along the FRONT edge (y = −D/2, measuring X) and one
// along the LEFT edge (x = −W/2, measuring Y). Origin is the front-left corner
// (0, 0 there). Tick marks are 3D line segments in scene.overlayRoot just outside
// the edge (pointing away from the canvas) on z = 0: minor every 10 mm, major +
// DOM label every 50 mm (every 20 mm if the canvas side ≤ 120 mm).
//
// When ≥ 1 node is selected, blue dimension lines run from each ruler edge to
// the combined world-bbox min edge, with editable distance labels. Clicking a
// distance label opens an inline input: Enter moves the selection along that
// axis so its bbox min sits at that distance from the edge (one undo step).
// W/D/H labels are editable only for exactly one shape node (resize); groups /
// multi-selection show them read-only.
//
// The rulers never capture pointer events on the canvas: selection, marquee,
// handles and Ctrl-drag orbit all work with them visible. The toolbar button /
// R key toggle visibility (localStorage 'cancad:rulers').
import * as THREE from 'three'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial'
import { useStore } from '../model/store'
import { worldBBox, evaluateWorld } from '../geometry/evaluate'
import { minSurfaceDistance, soupFromManifoldMesh } from '../geometry/meshDistance'
import { eulerToQuat } from '../model/ops'
import type { Vec3, Doc } from '../model/types'
import type { ViewportScene } from './scene'

const TICK_COLOR = 0x8a96a3
const TICK_LEN_MINOR = 1.5
const TICK_LEN_MAJOR = 3
const LABEL_COLOR = '#6b7785'
const DIM_COLOR = 0x1e88ff
const DIM_BG = 'rgba(30,136,255,0.95)'
const MIN_SIZE = 1
const LS_KEY = 'cancad:rulers'
const EPS = 1e-6

export interface ViewportRuler {
  setActive(visible: boolean): void
  isActive(): boolean
  /** Front-left corner of the canvas in world coordinates. */
  getOrigin(): Vec3 | null
  dispose(): void
}

function fmt(v: number): string {
  return (Math.round(v * 100) / 100).toString()
}

/** Label (major-tick) step: every 20 mm on small canvases (≤ 120 mm side), else 50 mm. */
export function labelStepForSize(size: number): number {
  return size <= 120 ? 20 : 50
}

/** Distance from the canvas edge to a world coordinate along one axis. */
export function distanceFromEdge(worldCoord: number, halfSize: number): number {
  return worldCoord + halfSize
}

/** World position of a bbox-min edge at a given distance from the canvas edge. */
export function worldAtDistance(dist: number, halfSize: number): number {
  return dist - halfSize
}

/** Translation delta that puts a bbox min edge exactly `dist` from the edge. */
export function moveDeltaForDistance(currentBBoxMin: number, dist: number, halfSize: number): number {
  return worldAtDistance(dist, halfSize) - currentBBoxMin
}

/** Clamp + round a canvas dimension (50–1000 mm, 1 mm step). */
export function clampCanvasDim(v: number): number {
  return Math.round(Math.min(1000, Math.max(50, v)))
}

interface RulerLine {
  line: THREE.Mesh
  positions: THREE.BufferAttribute
  visible: boolean
  worldA: THREE.Vector3
  worldB: THREE.Vector3
  update(): void
}

/** A dimension line drawn as a flat ribbon in the XY plane (WebGL lines are always 1 px, which
 *  vanished against the grid), with small perpendicular end caps. */
const DIM_LINE_WIDTH = 0.6 // mm
const DIM_CAP = 2.5 // mm, half-length of the end caps
function makeRulerLine(group: THREE.Group, color: number, opacity: number, renderOrder: number): RulerLine {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12 * 3), 3))
  geo.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11])
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide })
  const line = new THREE.Mesh(geo, mat)
  line.renderOrder = renderOrder
  line.raycast = () => {}
  line.visible = false
  group.add(line)
  const positions = geo.getAttribute('position') as THREE.BufferAttribute
  return {
    line,
    positions,
    visible: false,
    worldA: new THREE.Vector3(),
    worldB: new THREE.Vector3(),
    update(): void {
      line.visible = this.visible
      if (!this.visible) return
      const A = this.worldA, B = this.worldB
      const dir = new THREE.Vector3(B.x - A.x, B.y - A.y, 0)
      if (dir.lengthSq() < 1e-12) { line.visible = false; return }
      dir.normalize()
      const n = new THREE.Vector3(-dir.y, dir.x, 0)
      const quad = (i: number, p: THREE.Vector3, q: THREE.Vector3, half: number, across: THREE.Vector3) => {
        positions.setXYZ(i, p.x + across.x * half, p.y + across.y * half, p.z)
        positions.setXYZ(i + 1, q.x + across.x * half, q.y + across.y * half, q.z)
        positions.setXYZ(i + 2, q.x - across.x * half, q.y - across.y * half, q.z)
        positions.setXYZ(i + 3, p.x - across.x * half, p.y - across.y * half, p.z)
      }
      const w = DIM_LINE_WIDTH / 2
      quad(0, A, B, w, n)
      // end caps: short bars across the line at A and B
      quad(4, A.clone().addScaledVector(n, -DIM_CAP), A.clone().addScaledVector(n, DIM_CAP), w, dir)
      quad(8, B.clone().addScaledVector(n, -DIM_CAP), B.clone().addScaledVector(n, DIM_CAP), w, dir)
      positions.needsUpdate = true
      line.geometry.computeBoundingSphere()
    },
  }
}

function makeTickGroup(group: THREE.Group, color: number, renderOrder: number): THREE.LineSegments {
  const geo = new THREE.BufferGeometry()
  const mat = new THREE.LineBasicMaterial({ color, depthTest: false, depthWrite: false })
  const ticks = new THREE.LineSegments(geo, mat)
  ticks.renderOrder = renderOrder
  ticks.raycast = () => {}
  ticks.visible = false
  group.add(ticks)
  return ticks
}

function setTickSegments(obj: THREE.LineSegments, pts: Float32Array): void {
  const geo = obj.geometry
  geo.setAttribute('position', new THREE.BufferAttribute(pts, 3))
  geo.computeBoundingSphere()
}

export function createRuler(scene: ViewportScene): ViewportRuler {
  const { canvas, overlayRoot } = scene
  const container = canvas.parentElement as HTMLElement

  let disposed = false
  // UI preference, not doc state: rulers are visible by default.
  let visible = true
  try {
    if (typeof localStorage !== 'undefined') visible = localStorage.getItem(LS_KEY) !== '0'
  } catch { /* ignore */ }

  // ---------- 3D content (ticks + dimension lines) ----------
  const lineGroup = new THREE.Group()
  lineGroup.name = 'rulerLines'
  lineGroup.visible = false
  overlayRoot.add(lineGroup)

  const xTicks = makeTickGroup(lineGroup, TICK_COLOR, 940) // front edge, measures X
  const yTicks = makeTickGroup(lineGroup, TICK_COLOR, 940) // left edge, measures Y
  const lineX = makeRulerLine(lineGroup, DIM_COLOR, 0.9, 941)
  const lineY = makeRulerLine(lineGroup, DIM_COLOR, 0.9, 941)

  // True surface-to-surface measurement line (exactly two shape nodes selected):
  // a 3D fat line between the closest points, amber to stand out from the blue dims.
  const measureGeo = new LineSegmentsGeometry()
  measureGeo.setPositions([0, 0, 0, 0, 0, 0])
  const measureMat = new LineMaterial({ color: 0xff9800, linewidth: 2.5, depthTest: false, depthWrite: false, transparent: true, opacity: 0.95 })
  // LineMaterial resolves pixel-width lines against the drawing-buffer size; sync.ts
  // refreshes its own selection material per render for exactly this reason. Setting
  // resolution once at construction (before the canvas is sized) collapses the line.
  const updateMeasureResolution = (): void => {
    measureMat.resolution.set(scene.renderer.domElement.width, scene.renderer.domElement.height)
  }
  updateMeasureResolution()
  scene.onRenderNeeded(updateMeasureResolution)
  const measureLine = new LineSegments2(measureGeo, measureMat)
  measureLine.renderOrder = 942
  measureLine.raycast = () => {}
  measureLine.frustumCulled = false // positions change per selection; stale bounds would cull the line
  measureLine.visible = false
  lineGroup.add(measureLine)

  // ---------- HTML labels ----------
  const makeLabel = (style: string, editable: boolean): HTMLDivElement => {
    const div = document.createElement('div')
    div.style.cssText =
      `position:absolute;pointer-events:${editable ? 'auto' : 'none'};${style}` +
      'font:600 11px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:2px 6px;' +
      'border-radius:3px;white-space:nowrap;transform:translate(-50%,-50%);user-select:none;z-index:20;display:none' +
      (editable ? ';cursor:text' : '')
    div.dataset.rulerLabel = '1'
    container.appendChild(div)
    return div
  }
  const labelX = makeLabel(`background:${DIM_BG};color:#fff;`, true)
  const labelY = makeLabel(`background:${DIM_BG};color:#fff;`, true)
  const labelW = makeLabel(`background:${DIM_BG};color:#fff;`, true)
  const labelD = makeLabel(`background:${DIM_BG};color:#fff;`, true)
  const labelH = makeLabel(`background:${DIM_BG};color:#fff;`, true)
  const labelM = makeLabel('background:rgba(255,152,0,0.95);color:#fff;', false)
  const dimLabels = [labelX, labelY, labelW, labelD, labelH, labelM]

  const tickLabels: HTMLDivElement[] = []
  const makeTickLabel = (): HTMLDivElement => {
    const div = makeLabel(`background:rgba(255,255,255,0.75);color:${LABEL_COLOR};border:1px solid rgba(107,119,133,0.25);`, false)
    tickLabels.push(div)
    return div
  }
  let xTickPool: HTMLDivElement[] = []
  let yTickPool: HTMLDivElement[] = []
  for (let i = 0; i < 50; i++) makeTickLabel()
  for (let i = 0; i < 50; i++) makeTickLabel()

  const hideDimLabels = (): void => {
    for (const l of dimLabels) l.style.display = 'none'
  }
  const hideTickLabels = (): void => {
    for (const l of tickLabels) l.style.display = 'none'
  }

  // ---------- Inline number input ----------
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

  const openInput = (label: HTMLDivElement, value: number, apply: (v: number) => void): void => {
    inputDiv.style.display = 'block'
    // Keep the editor inside the viewport: an input outside it makes focus() scroll the whole
    // app container (overflow:hidden still scrolls programmatically) and the UI jumps.
    const cw = container.clientWidth, ch = container.clientHeight
    inputDiv.style.left = `${Math.max(4, Math.min(cw - 90, label.offsetLeft - 34))}px`
    inputDiv.style.top = `${Math.max(4, Math.min(ch - 30, label.offsetTop + 14))}px`
    inputEl.value = String(Math.round(value * 100) / 100)
    inputApply = apply
    inputEl.focus({ preventScroll: true })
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
      if (isFinite(v) && inputApply) inputApply(v)
      closeInput()
    } else if (e.key === 'Escape') {
      closeInput()
    }
  })
  inputEl.addEventListener('blur', closeInput)
  // Keep global shortcuts from seeing keys while editing.
  const stopKey = (e: KeyboardEvent): void => {
    if (document.activeElement === inputEl) e.stopPropagation()
  }

  // ---------- World → canvas-relative screen projection ----------
  const project = (v: THREE.Vector3): [number, number] | null => {
    const rect = canvas.getBoundingClientRect()
    if (rect.height < 2) return null
    const cam = scene.camera
    cam.updateMatrixWorld(true)
    const clip = new THREE.Vector4(v.x, v.y, v.z, 1).applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix)
    if (clip.w <= 0) return null
    const nx = clip.x / clip.w
    const ny = clip.y / clip.w
    if (!isFinite(nx) || !isFinite(ny)) return null
    return [((nx + 1) / 2) * rect.width, ((1 - ny) / 2) * rect.height]
  }

  const showLabel = (label: HTMLDivElement, world: THREE.Vector3, text: string): void => {
    const sp = project(world)
    if (!sp) { label.style.display = 'none'; return }
    label.textContent = text
    label.style.display = 'block'
    label.style.left = `${sp[0]}px`
    label.style.top = `${sp[1]}px`
  }
  const hideLabel = (label: HTMLDivElement): void => { label.style.display = 'none' }

  // ---------- Canvas geometry + ticks (rebuilt when workplaneSize changes) ----------
  let curW = -1
  let curD = -1
  const halfOf = (side: number): number => side / 2

  const buildTicks = (w: number, d: number): void => {
    const hw = halfOf(w)
    const hd = halfOf(d)
    // X ruler: front edge (y = −D/2), ticks point in −Y (away from canvas).
    const ptsX: number[] = []
    for (let x = -hw; x <= hw + EPS; x += 10) {
      const major = Math.abs(x + hw) % labelStepForSize(w) < EPS || Math.abs(x + hw) % labelStepForSize(w) > 10 - EPS
      const len = major ? TICK_LEN_MAJOR : TICK_LEN_MINOR
      ptsX.push(x, -hd, 0.03, x, -hd - len, 0.03)
    }
    setTickSegments(xTicks, new Float32Array(ptsX))
    // Y ruler: left edge (x = −W/2), ticks point in −X.
    const ptsY: number[] = []
    for (let y = -hd; y <= hd + EPS; y += 10) {
      const major = Math.abs(y + hd) % labelStepForSize(d) < EPS || Math.abs(y + hd) % labelStepForSize(d) > 10 - EPS
      const len = major ? TICK_LEN_MAJOR : TICK_LEN_MINOR
      ptsY.push(-hw, y, 0.03, -hw - len, y, 0.03)
    }
    setTickSegments(yTicks, new Float32Array(ptsY))
    curW = w
    curD = d
  }

  // Screen-space label layout (called on every render / store change).
  const layoutLabels = (): void => {
    hideTickLabels()
    if (!visible) { hideDimLabels(); return }
    const settings = useStore.getState().doc.settings
    const [w, d] = settings.workplaneSize
    if (w !== curW || d !== curD) buildTicks(w, d)
    const hw = halfOf(w)
    const hd = halfOf(d)
    const stepX = labelStepForSize(w)
    const stepY = labelStepForSize(d)
    // X labels along the front edge, just outside (below in top view).
    for (let i = 0; i < xTickPool.length; i++) hideLabel(xTickPool[i])
    xTickPool = []
    for (let v = 0; v <= w + EPS; v += stepX) {
      if (xTickPool.length >= tickLabels.length / 2) break
      xTickPool.push(showTickLabel(v, new THREE.Vector3(-hw + v, -hd - TICK_LEN_MAJOR - 2, 0)))
    }
    for (let i = 0; i < yTickPool.length; i++) hideLabel(yTickPool[i])
    yTickPool = []
    for (let v = stepY; v <= d + EPS; v += stepY) { // the corner's 0 is already on the X ruler
      if (yTickPool.length >= tickLabels.length / 2) break
      yTickPool.push(showTickLabel(v, new THREE.Vector3(-hw - TICK_LEN_MAJOR - 2, -hd + v, 0)))
    }
    refreshDim()
  }

  const showTickLabel = (value: number, world: THREE.Vector3): HTMLDivElement => {
    const div = tickLabels.find((l) => l.style.display === 'none') ?? tickLabels[tickLabels.length - 1]
    showLabel(div, world, fmt(value))
    return div
  }

  // ---------- Selection measurements ----------
  // Triangle soups of shape nodes, cached by node content (kind/size/transform/params/hole)
  // so refreshDim (which runs on every doc change, including drags) doesn't re-tessellate.
  const soupCache = new Map<string, Float32Array | null>()
  const soupOf = (d: Doc, id: string): Float32Array | null => {
    const node = d.nodes[id]
    if (!node || node.type !== 'shape') return null
    const key = `${id}|${JSON.stringify([node.kind, node.size, node.transform, node.params, node.hole])}`
    if (soupCache.has(key)) return soupCache.get(key) ?? null
    if (soupCache.size > 64) soupCache.clear()
    let soup: Float32Array | null = null
    try {
      const world = evaluateWorld(d, id) // cached upstream by evaluate.ts
      try {
        soup = soupFromManifoldMesh(world.getMesh())
      } finally {
        world.delete()
      }
    } catch {
      soup = null
    }
    soupCache.set(key, soup)
    return soup
  }

  const refreshDim = (): void => {
    lineX.visible = false
    lineY.visible = false
    lineX.update()
    lineY.update()
    measureLine.visible = false
    hideDimLabels()

    const store = useStore.getState()
    const sel = store.selection
    if (!visible || sel.length === 0) return
    // Step aside while the workplane or fillet-edge tool owns clicks (labels are clickable and
    // would cover the faces / edges being picked) — same as the resize handles do.
    const bf = (window as any).__bf
    if (bf?.debugWorkplane?.()?.active || bf?.debugEdgePick?.()?.active) return

    const doc = store.doc
    const box = new THREE.Box3()
    let any = false
    for (const id of sel) {
      const node = doc.nodes[id]
      if (!node || node.hidden) continue
      try {
        const bb = worldBBox(doc, id)
        box.expandByPoint(new THREE.Vector3(bb.min[0], bb.min[1], bb.min[2]))
        box.expandByPoint(new THREE.Vector3(bb.max[0], bb.max[1], bb.max[2]))
        any = true
      } catch { /* geometry not ready yet */ }
    }
    if (!any || box.isEmpty()) return

    const settings = doc.settings
    const [w, d] = settings.workplaneSize
    const hw = halfOf(w)
    const hd = halfOf(d)
    const minX = box.min.x
    const minY = box.min.y
    const distX = distanceFromEdge(minX, hw)
    const distY = distanceFromEdge(minY, hd)
    const zCenter = (box.min.z + box.max.z) / 2

    // Blue dimension lines along the edges (clamped inside the canvas).
    if (Math.abs(distX) > 0.01) {
      // From the LEFT edge across to the part's min-X face, at the part's centre Y (Tinkercad-style).
      const cx = THREE.MathUtils.clamp(minX, -hw, hw)
      const yAt = THREE.MathUtils.clamp((box.min.y + box.max.y) / 2, -hd, hd)
      lineX.worldA.set(-hw, yAt, 0.05)
      lineX.worldB.set(cx, yAt, 0.05)
      lineX.visible = true
      lineX.update()
      showLabel(labelX, new THREE.Vector3((-hw + cx) / 2, yAt, 0.05), `X ${fmt(distX)}`)
    }
    if (Math.abs(distY) > 0.01) {
      // From the FRONT edge across to the part's min-Y face, at the part's centre X.
      const cy = THREE.MathUtils.clamp(minY, -hd, hd)
      const xAt = THREE.MathUtils.clamp((box.min.x + box.max.x) / 2, -hw, hw)
      lineY.worldA.set(xAt, -hd, 0.05)
      lineY.worldB.set(xAt, cy, 0.05)
      lineY.visible = true
      lineY.update()
      showLabel(labelY, new THREE.Vector3(xAt, (-hd + cy) / 2, 0.05), `Y ${fmt(distY)}`)
    }

    const bw = box.max.x - box.min.x
    const bd = box.max.y - box.min.y
    const bh = box.max.z - box.min.z
    // W/D/H labels sit OUTSIDE the part (next to the edge they measure), clear of the handles.
    const pad = Math.max(4, 0.15 * Math.max(bw, bd))
    const centerW = new THREE.Vector3((box.min.x + box.max.x) / 2, box.min.y - pad, box.min.z)
    const centerD = new THREE.Vector3(box.max.x + pad, (box.min.y + box.max.y) / 2, box.min.z)
    const centerH = new THREE.Vector3(box.min.x - pad * 0.7, box.min.y - pad * 0.7, zCenter)
    showLabel(labelW, centerW, `W ${fmt(bw)}`)
    showLabel(labelD, centerD, `D ${fmt(bd)}`)
    showLabel(labelH, centerH, `H ${fmt(bh)}`)

    // True surface-to-surface distance: exactly two shape nodes selected. The W/D/H
    // labels above are bbox approximations; this is the real closest-point distance
    // between the two tessellated surfaces (amber line + label). Cached per node
    // content so drags don't re-tessellate on every mouse-move.
    if (sel.length === 2) {
      const idA = sel[0]
      const idB = sel[1]
      const nodeA = doc.nodes[idA]
      const nodeB = doc.nodes[idB]
      if (nodeA?.type === 'shape' && nodeB?.type === 'shape') {
        const soupA = soupOf(doc, idA)
        const soupB = soupOf(doc, idB)
        if (soupA && soupB) {
          const hit = minSurfaceDistance(soupA, soupB)
          if (hit && isFinite(hit.dist)) {
            measureGeo.setPositions([...hit.pa, ...hit.pb])
            measureLine.visible = true
            const mid = new THREE.Vector3(
              (hit.pa[0] + hit.pb[0]) / 2,
              (hit.pa[1] + hit.pb[1]) / 2,
              (hit.pa[2] + hit.pb[2]) / 2,
            )
            showLabel(labelM, mid, `⇹ ${fmt(hit.dist)} mm`)
          }
        }
      }
    }
    // No requestRender() here: layoutLabels runs FROM the render-needed callback, and
    // requestRender() calls those callbacks synchronously → infinite recursion.
  }

  // ---------- Label editing ----------
  // X/Y distance: move the whole selection so its bbox min sits at that distance
  // from the edge. One undo step (updateNodes, no interaction batching).
  const applyDistance = (axis: 0 | 1, dist: number): void => {
    const store = useStore.getState()
    const sel = store.selection
    if (sel.length === 0) return
    const doc = store.doc
    const [w, d] = doc.settings.workplaneSize
    const box = new THREE.Box3()
    let any = false
    for (const id of sel) {
      const node = doc.nodes[id]
      if (!node || node.hidden) continue
      try {
        const bb = worldBBox(doc, id)
        box.expandByPoint(new THREE.Vector3(bb.min[0], bb.min[1], bb.min[2]))
        box.expandByPoint(new THREE.Vector3(bb.max[0], bb.max[1], bb.max[2]))
        any = true
      } catch { /* skip */ }
    }
    if (!any || box.isEmpty()) return
    const half = axis === 0 ? halfOf(w) : halfOf(d)
    const shift = moveDeltaForDistance(axis === 0 ? box.min.x : box.min.y, dist, half)
    if (Math.abs(shift) < 1e-6) return
    const patches: Record<string, { transform: { position: Vec3 } }> = {}
    for (const id of sel) {
      const n = doc.nodes[id]
      if (!n || n.locked) continue
      const p = n.transform.position
      patches[id] = {
        transform: {
          position: axis === 0 ? [p[0] + shift, p[1], p[2]] : [p[0], p[1] + shift, p[2]],
        },
      }
    }
    if (Object.keys(patches).length > 0) store.updateNodes(patches as any)
  }

  // W/D/H: resize only when exactly ONE shape node is selected.
  const applySize = (axis: 0 | 1 | 2, worldTarget: number): void => {
    const store = useStore.getState()
    if (store.selection.length !== 1) return
    const id = store.selection[0]
    const node = store.doc.nodes[id]
    if (!node || node.type !== 'shape' || node.hidden) return
    const bb = worldBBox(store.doc, id)
    const cur = axis === 0 ? bb.max[0] - bb.min[0] : axis === 1 ? bb.max[1] - bb.min[1] : bb.max[2] - bb.min[2]
    const q = eulerToQuat(node.transform.rotation)
    const localDelta = new THREE.Vector3(axis === 0 ? worldTarget - cur : 0, axis === 1 ? worldTarget - cur : 0, axis === 2 ? worldTarget - cur : 0)
      .applyQuaternion(q.clone().invert())
    store.updateNode(id, {
      size: [
        Math.max(MIN_SIZE, node.size[0] + localDelta.x),
        Math.max(MIN_SIZE, node.size[1] + localDelta.y),
        Math.max(MIN_SIZE, node.size[2] + localDelta.z),
      ],
    } as any)
  }

  const bindLabel = (label: HTMLDivElement, getValue: () => number, apply: (v: number) => void): void => {
    label.onclick = (ev) => {
      ev.stopPropagation()
      openInput(label, getValue(), apply)
    }
  }

  // Rebind every store change (closures capture the current selection/doc).
  const bindLabels = (): void => {
    const store = useStore.getState()
    const sel = store.selection
    bindLabel(labelX, () => {
      const box = selWorldBox(store.doc, sel)
      return box ? distanceFromEdge(box.min.x, halfOf(store.doc.settings.workplaneSize[0])) : 0
    }, (v) => applyDistance(0, v))
    bindLabel(labelY, () => {
      const box = selWorldBox(store.doc, sel)
      return box ? distanceFromEdge(box.min.y, halfOf(store.doc.settings.workplaneSize[1])) : 0
    }, (v) => applyDistance(1, v))

    const singleShape = sel.length === 1 && store.doc.nodes[sel[0]]?.type === 'shape'
    const sizeGet = (a: 0 | 1 | 2): () => number => () => {
      const box = selWorldBox(store.doc, sel)
      if (!box) return 0
      return a === 0 ? box.max.x - box.min.x : a === 1 ? box.max.y - box.min.y : box.max.z - box.min.z
    }
    if (singleShape) {
      bindLabel(labelW, sizeGet(0), (v) => applySize(0, v))
      bindLabel(labelD, sizeGet(1), (v) => applySize(1, v))
      bindLabel(labelH, sizeGet(2), (v) => applySize(2, v))
    } else {
      // Read-only: clear handlers, keep labels visible.
      labelW.onclick = null
      labelD.onclick = null
      labelH.onclick = null
    }
  }

  const selWorldBox = (doc: any, sel: string[]): THREE.Box3 | null => {
    const box = new THREE.Box3()
    let any = false
    for (const id of sel) {
      const node = doc.nodes[id]
      if (!node || node.hidden) continue
      try {
        const bb = worldBBox(doc, id)
        box.expandByPoint(new THREE.Vector3(bb.min[0], bb.min[1], bb.min[2]))
        box.expandByPoint(new THREE.Vector3(bb.max[0], bb.max[1], bb.max[2]))
        any = true
      } catch { /* skip */ }
    }
    return any ? box : null
  }

  // ---------- Visibility ----------
  const applyVisibility = (): void => {
    lineGroup.visible = visible
    if (!visible) {
      hideTickLabels()
      hideDimLabels()
      lineX.visible = false
      lineY.visible = false
      lineX.update()
      lineY.update()
    } else {
      layoutLabels()
    }
    scene.requestRender()
  }

  // Re-layout on every camera change / render request.
  scene.onRenderNeeded(() => {
    if (disposed || !visible) return
    layoutLabels()
  })

  // Rebuild ticks when the canvas size changes; refresh measurements on doc/selection changes.
  let unsub: (() => void) | null = null
  if (useStore.subscribe) {
    unsub = useStore.subscribe(() => {
      if (disposed) return
      const settings = useStore.getState().doc.settings
      if (settings.workplaneSize[0] !== curW || settings.workplaneSize[1] !== curD) {
        layoutLabels() // rebuilds ticks + re-lays out
      } else {
        refreshDim()
      }
      bindLabels()
      scene.requestRender()
    })
  }

  const setActive = (v: boolean): void => {
    visible = v
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(LS_KEY, v ? '1' : '0')
    } catch { /* ignore */ }
    applyVisibility()
  }

  const getOrigin = (): Vec3 | null => {
    const [w, d] = useStore.getState().doc.settings.workplaneSize
    return [-halfOf(w), -halfOf(d), 0]
  }

  // ---------- Debug hooks ----------
  ;(window as any).__bf = (window as any).__bf ?? {}
  const labelText = (el: HTMLDivElement): string | null =>
    el.style.display !== 'none' ? el.textContent : null
  ;(window as any).__bf.debugRuler = (): {
    active: boolean
    origin: Vec3 | null
    labels: { x: string | null; y: string | null; w: string | null; d: string | null; h: string | null }
  } => ({
    active: visible,
    origin: getOrigin(),
    labels: {
      x: labelText(labelX),
      y: labelText(labelY),
      w: labelText(labelW),
      d: labelText(labelD),
      h: labelText(labelH),
    },
  })
  ;(window as any).__bf.setRulerTool = (v: boolean) => setActive(v)

  // Initial state.
  applyVisibility()

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    if (unsub) unsub()
    for (const l of tickLabels) l.remove()
    for (const l of dimLabels) l.remove()
    inputDiv.remove()
    overlayRoot.remove(lineGroup)
    lineGroup.traverse((o: THREE.Object3D) => {
      const m = o as THREE.Mesh
      if (m.geometry) m.geometry.dispose()
      if (m.material) {
        const mats = Array.isArray(m.material) ? m.material : [m.material]
        mats.forEach((mm) => mm.dispose())
      }
    })
    delete (window as any).__bf.debugRuler
    delete (window as any).__bf.setRulerTool
  }

  return { setActive, isActive: () => visible, getOrigin, dispose }
}
