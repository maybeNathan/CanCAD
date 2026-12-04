// BoolForge viewport — edge-pick tool for B-rep fillets.
//
// `startEdgePick(nodeId)` asks the injected BrepApi for the node's pickable
// edges (local frame, pre-fillet), draws every edge as a line in WORLD space
// (node world matrix) on top of the scene (depthTest off, high renderOrder,
// 2 px LineMaterial), highlights the nearest edge under the cursor in blue
// (#1e88ff) and toggles its selection on click (selected = orange #ff8a00).
// Escape cancels. While active, normal selection / handles / drag are
// suspended (handles yield like they do for the workplane tool).
import { isCameraDrag } from './scene'
import * as THREE from 'three'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial'
import { getBrepApi } from '../geometry/brepRouting'
import { nodeWorldMatrix } from '../geometry/evaluate'
import { useStore } from '../model/store'
import { THEME, type ViewportScene } from './scene'
import type { EdgeRef } from '../model/types'
import type { PickEdge } from '../brep/api'

const HIT_DIST_PX = 8 // screen-space pick radius
const BASE_COLOR = 0x5b6b7c
const HOVER_COLOR = new THREE.Color(THEME.selection) // #1e88ff
const SELECTED_COLOR = new THREE.Color('#ff8a00')

export interface EdgePick {
  /** Start picking edges on `nodeId`. `preselect` (indices) are selected immediately.
   *  No-op (returns false) if no API or unsupported. */
  start(nodeId: string, preselect?: number[]): Promise<boolean>
  stop(): void
  /** Apply: stop and deliver the picked EdgeRefs to the Inspector. */
  apply(): void
  active(): boolean
  /** EdgeRefs for every selected edge (empty until selection is toggled). */
  getPickedRefs(): EdgeRef[]
  /** Indices of selected edges (debug / e2e). */
  debugSelected(): number[]
  /** Debug / e2e: pickable edge count + canvas-relative screen midpoint of each, plus world mid. */
  debugEdges(): Array<{ index: number; x: number; y: number; worldMid: [number, number, number] }>
  dispose(): void
}

interface PickState {
  nodeId: string
  edges: PickEdge[]
  worldSegs: Array<{ a: THREE.Vector3; b: THREE.Vector3; mid: THREE.Vector3 }>
  selected: Set<number>
  hover: number
  lines: LineSegments2[]
}

function distToSegment2D(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0
  t = Math.max(0, Math.min(1, t))
  const qx = ax + t * dx
  const qy = ay + t * dy
  return Math.hypot(px - qx, py - qy)
}

export function createEdgePick(scene: ViewportScene): EdgePick {
  const { canvas, scene: threeScene, objectsRoot } = scene
  let disposed = false
  let state: PickState | null = null

  const root = new THREE.Group()
  root.name = 'edgePickLines'
  root.renderOrder = 990
  root.visible = false
  threeScene.add(root)

  // HTML tooltip (edge length in mm) + hint chip ("Esc to cancel · click edges to select").
  const container = canvas.parentElement as HTMLElement
  const tooltip = document.createElement('div')
  tooltip.style.cssText =
    'position:absolute;pointer-events:none;background:rgba(30,136,255,0.95);color:#fff;' +
    'font:600 11px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:2px 6px;' +
    'border-radius:3px;white-space:nowrap;transform:translate(-50%,-160%);z-index:25;display:none;user-select:none'
  container.appendChild(tooltip)

  const hintChip = document.createElement('div')
  hintChip.dataset.bf = 'edge-pick-hint'
  hintChip.textContent = 'Esc to cancel · click edges to select'
  hintChip.style.cssText =
    'position:absolute;top:12px;left:50%;transform:translateX(-50%);pointer-events:none;' +
    'background:rgba(255,255,255,0.92);color:#4a5568;font:600 11px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;' +
    'padding:4px 10px;border-radius:6px;box-shadow:0 1px 3px rgba(0,0,0,0.15);z-index:25;display:none;user-select:none'
  container.appendChild(hintChip)

  const makeLineMat = (): LineMaterial =>
    new LineMaterial({
      color: new THREE.Color(BASE_COLOR),
      linewidth: 3, // pixels
      transparent: true,
      opacity: 0.95,
      depthTest: false,
      depthWrite: false,
    })

  // ---------- Build / teardown ----------

  const clearLines = (): void => {
    if (!state) return
    for (const l of state.lines) {
      root.remove(l)
      l.geometry.dispose()
      ;(l.material as THREE.Material).dispose()
    }
    state.lines = []
  }

  const applyColors = (): void => {
    if (!state) return
    state.lines.forEach((line, i) => {
      const mat = line.material as LineMaterial
      if (state!.selected.has(i)) mat.color.copy(SELECTED_COLOR)
      else if (i === state!.hover) mat.color.copy(HOVER_COLOR)
      else mat.color.setHex(BASE_COLOR)
    })
  }

  const projectToScreen = (v: THREE.Vector3): [number, number] => {
    const activeCam = scene.controls.object as THREE.Camera
    activeCam.updateMatrixWorld(true)
    const clip4 = new THREE.Vector4(v.x, v.y, v.z, 1)
      .applyMatrix4(activeCam.matrixWorldInverse)
      .applyMatrix4(activeCam.projectionMatrix)
    if (clip4.w <= 0) return [0, 0]
    const rect = canvas.getBoundingClientRect()
    const ndcX = clip4.x / clip4.w
    const ndcY = clip4.y / clip4.w
    return [((ndcX + 1) / 2) * rect.width, ((1 - ndcY) / 2) * rect.height]
  }

  const updateResolution = (): void => {
    if (!state) return
    for (const line of state.lines) {
      ;(line.material as LineMaterial).resolution.set(
        canvas.width,
        canvas.height,
      )
    }
  }

  const buildLines = async (nodeId: string, edges: PickEdge[], preselect: number[] = []): Promise<void> => {
    const doc = useStore.getState().doc
    const worldMat = nodeWorldMatrix(doc, nodeId)
    state = {
      nodeId,
      edges,
      worldSegs: edges.map((e) => ({
        a: new THREE.Vector3(e.a[0], e.a[1], e.a[2]).applyMatrix4(worldMat),
        b: new THREE.Vector3(e.b[0], e.b[1], e.b[2]).applyMatrix4(worldMat),
        mid: new THREE.Vector3(e.mid[0], e.mid[1], e.mid[2]).applyMatrix4(worldMat),
      })),
      selected: new Set(preselect.filter((i) => i >= 0 && i < edges.length)),
      hover: -1,
      lines: [],
    }

    for (const seg of state.worldSegs) {
      const positions = [seg.a.x, seg.a.y, seg.a.z, seg.b.x, seg.b.y, seg.b.z]
      const line = new LineSegments2(
        new LineSegmentsGeometry().setPositions(positions),
        makeLineMat(),
      )
      line.raycast = () => {} // never intercept mesh picking
      line.renderOrder = 990
      root.add(line)
      state.lines.push(line)
    }
    root.visible = true
    hintChip.style.display = 'block'
    updateResolution()
    scene.requestRender()
  }

  const start = async (nodeId: string, preselect: number[] = []): Promise<boolean> => {
    if (disposed || state) return false
    const api = getBrepApi()
    const doc = useStore.getState().doc
    if (!api || !doc.nodes[nodeId]) return false
    const support = api.supported(doc, nodeId)
    if (!support.ok) return false

    let edges: PickEdge[]
    try {
      edges = await api.edges(doc, nodeId)
    } catch (err) {
      console.error('edgePick: failed to list edges', err)
      return false
    }
    if (disposed) return false
    // Keep the node selected in the store (it was selected to open the Inspector).
    if (!useStore.getState().selection.includes(nodeId)) {
      useStore.getState().select([nodeId])
    }
    await buildLines(nodeId, edges, preselect)
    if (preselect.length > 0) {
      applyColors()
      scene.requestRender()
      // Live update so the Inspector's draft panel shows the pre-selection.
      ;(window as any).__bf?.onEdgePickChange?.(getPickedRefs())
    }
    return true
  }

  const getPickedRefs = (): EdgeRef[] => {
    if (!state) return []
    const refs: EdgeRef[] = []
    for (const i of [...state.selected].sort((a, b) => a - b)) {
      refs.push(state.edges[i].ref)
    }
    return refs
  }

  const stop = (commit?: 'apply' | 'cancel'): void => {
    if (!state) return
    const refs = getPickedRefs()
    clearLines()
    state = null
    root.visible = false
    hintChip.style.display = 'none'
    tooltip.style.display = 'none'
    canvas.style.cursor = ''
    scene.requestRender()
    if (commit === 'apply') {
      ;(window as any).__bf?.onEdgePickDone?.({ kind: 'refs', refs })
    } else if (commit === 'cancel') {
      ;(window as any).__bf?.onEdgePickCancel?.()
    }
  }

  // ---------- Pointer interaction ----------

  const hitTest = (e: PointerEvent): number => {
    if (!state) return -1
    const rect = canvas.getBoundingClientRect()
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top
    let best = -1
    let bestDist = HIT_DIST_PX
    for (let i = 0; i < state.worldSegs.length; i++) {
      const seg = state.worldSegs[i]
      const [ax, ay] = projectToScreen(seg.a)
      const [bx, by] = projectToScreen(seg.b)
      const d = distToSegment2D(mx, my, ax, ay, bx, by)
      if (d < bestDist) {
        bestDist = d
        best = i
      }
    }
    return best
  }

  const onPointerDown = (e: PointerEvent): void => {
    if (!state || e.button !== 0) return
    if (isCameraDrag(e)) return // Ctrl-drag = camera
    if (canvas.contains(e.target as Node) === false) return
    const idx = hitTest(e)
    if (idx >= 0) {
      e.stopImmediatePropagation()
      e.preventDefault()
      if (state.selected.has(idx)) state.selected.delete(idx)
      else state.selected.add(idx)
      // live update for the Inspector's draft panel
      ;(window as any).__bf?.onEdgePickChange?.(getPickedRefs())
      applyColors()
      scene.requestRender()
    } else {
      // Empty space: suspend selection.ts's marquee / clear-selection
      // behavior, but keep the node selected.
      e.stopImmediatePropagation()
    }
  }

  const onPointerMove = (e: PointerEvent): void => {
    if (!state) return
    const idx = hitTest(e)
    if (idx !== state.hover) {
      state.hover = idx
      applyColors()
      canvas.style.cursor = idx >= 0 ? 'pointer' : ''
      scene.requestRender()
    }
    // Tooltip: hovered edge length in mm, positioned near the cursor.
    if (idx >= 0) {
      const seg = state.worldSegs[idx]
      const len = seg.a.distanceTo(seg.b)
      const rect = canvas.getBoundingClientRect()
      tooltip.textContent = `${Math.round(len * 100) / 100} mm`
      tooltip.style.display = 'block'
      tooltip.style.left = `${e.clientX - rect.left}px`
      tooltip.style.top = `${e.clientY - rect.top - 8}px`
    } else {
      tooltip.style.display = 'none'
    }
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || !state) return
    e.stopPropagation()
    e.preventDefault()
    stop('cancel')
  }

  canvas.addEventListener('pointerdown', onPointerDown, true)
  canvas.addEventListener('pointermove', onPointerMove)
  window.addEventListener('keydown', onKeyDown, true)
  scene.onRenderNeeded(updateResolution)

  // Debug hook for e2e: expose state + projected edge midpoints.
  ;(window as any).__bf = (window as any).__bf ?? {}
  ;(window as any).__bf.debugEdgePick = (select?: number[]): {
    active: boolean
    nodeId: string
    edgeCount: number
    selected: number[]
    edges: Array<{ index: number; x: number; y: number; worldMid: [number, number, number] }>
  } | null => {
    if (!state) return null
    if (select) {
      state.selected = new Set(select)
      applyColors()
      scene.requestRender()
      // Live update so the Inspector's draft panel shows the programmatic selection.
      ;(window as any).__bf?.onEdgePickChange?.(getPickedRefs())
    }
    return {
      active: true,
      nodeId: state.nodeId,
      edgeCount: state.edges.length,
      selected: [...state.selected],
      edges: state.worldSegs.map((seg, i) => {
        const [x, y] = projectToScreen(seg.mid)
        return {
          index: i,
          x: Math.round(x * 100) / 100,
          y: Math.round(y * 100) / 100,
          worldMid: [seg.mid.x, seg.mid.y, seg.mid.z] as [number, number, number],
        }
      }),
    }
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    stop()
    canvas.removeEventListener('pointerdown', onPointerDown, true)
    canvas.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('keydown', onKeyDown, true)
    root.removeFromParent()
    tooltip.remove()
    hintChip.remove()
    if ((window as any).__bf?.debugEdgePick) delete (window as any).__bf.debugEdgePick
  }

  return {
    start,
    stop,
    /** Apply: stop and hand the picked EdgeRefs to the Inspector draft panel. */
    apply: () => stop('apply'),
    active: () => state != null,
    getPickedRefs,
    debugSelected: () => (state ? [...state.selected] : []),
    debugEdges: () => {
      if (!state) return []
      return state.worldSegs.map((seg, i) => {
        const [x, y] = projectToScreen(seg.mid)
        return {
          index: i,
          x: Math.round(x * 100) / 100,
          y: Math.round(y * 100) / 100,
          worldMid: [seg.mid.x, seg.mid.y, seg.mid.z] as [number, number, number],
        }
      })
    },
    dispose,
  }
}
