// CanCAD viewport — pointer picking, marquee selection and workplane drag.
import { isCameraDrag } from './scene'
import * as THREE from 'three'
import { useStore } from '../model/store'
import { worldBBox } from '../geometry/evaluate'
import type { Vec3 } from '../model/types'
import { docSnapCandidates, findSnapTarget, type SnapCandidate } from './snap'
import type { ViewportScene } from './scene'

type PosPatch = { transform: { position: Vec3 } }

const DRAG_THRESHOLD = 4 // px before a left drag becomes marquee / move
const SNAP_THRESHOLD_PX = 12 // geometry-snap capture radius (screen px)

export interface ViewportSelection {
  dispose(): void
}

export function createSelection(scene: ViewportScene): ViewportSelection {
  const { canvas, objectsRoot, controls } = scene
  const raycaster = new THREE.Raycaster()
  let disposed = false

  const pointer = new THREE.Vector2()
  const setPointer = (e: PointerEvent): void => {
    const rect = canvas.getBoundingClientRect()
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1
  }

  const pickMeshes = (e: PointerEvent): THREE.Object3D[] => {
    setPointer(e)
    raycaster.setFromCamera(pointer, scene.camera) // live (ortho-aware)
    const hits = raycaster.intersectObjects(objectsRoot.children, false)
    // Return only the actual mesh objects (skip line/edge overlays).
    return hits.map((h) => h.object as THREE.Mesh)
  }

  // ---------- Hover cursor ----------
  const onPointerMove = (e: PointerEvent): void => {
    if (dragState !== null) return
    if ((window as any).__bf?.debugEdgePick?.()?.active) return
    const hits = pickMeshes(e)
    const hit = hits.length > 0 ? hits[0] : null
    if (!hit) {
      canvas.style.cursor = 'default'
      return
    }
    const nodeId = hit.userData && hit.userData.nodeId ? (hit.userData.nodeId as string) : null
    if (!nodeId) {
      canvas.style.cursor = 'default'
      return
    }
    const isSelected = useStore.getState().selection.includes(nodeId)
    canvas.style.cursor = isSelected ? 'move' : 'pointer'
  }

  // ---------- Drag state machine ----------
  interface DragState {
    mode: 'pending' | 'marquee' | 'move'
    startX: number
    startY: number
    lastX: number
    lastY: number
    clickNodeId: string | null
    toggle: boolean
    marqueeDiv: HTMLDivElement | null
    // move mode
    basePositions: Record<string, [number, number, number]>
    plane: THREE.Plane
    planePoint: THREE.Vector3
    hitPoint: THREE.Vector3
    /** world-space snap points of non-moving nodes, built at drag start (v1 geometry snap) */
    snapCandidates: SnapCandidate[]
  }
  let dragState: DragState | null = null

  const container = canvas.parentElement as HTMLElement

  const startMarquee = (e: PointerEvent, toggle: boolean): void => {
    const div = document.createElement('div')
    div.style.position = 'absolute'
    div.style.border = '1px solid #1e88ff'
    div.style.background = 'rgba(30,136,255,0.08)'
    div.style.pointerEvents = 'none'
    div.className = 'bf-marquee'
    div.style.zIndex = '10'
    const rect = container.getBoundingClientRect()
    div.style.left = `${e.clientX - rect.left}px`
    div.style.top = `${e.clientY - rect.top}px`
    div.style.width = '0px'
    div.style.height = '0px'
    removeMarquees()
    container.appendChild(div)
    dragState = {
      mode: 'marquee',
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      clickNodeId: null,
      toggle,
      marqueeDiv: div,
      basePositions: {},
      plane: new THREE.Plane(new THREE.Vector3(0, 0, 1), 0),
      planePoint: new THREE.Vector3(),
      hitPoint: new THREE.Vector3(),
      snapCandidates: [],
    }
    controls.enabled = false
  }

  const updateMarquee = (e: PointerEvent): void => {
    const ds = dragState!
    const rect = container.getBoundingClientRect()
    const x0 = Math.min(ds.startX, e.clientX) - rect.left
    const y0 = Math.min(ds.startY, e.clientY) - rect.top
    const x1 = Math.max(ds.startX, e.clientX) - rect.left
    const y1 = Math.max(ds.startY, e.clientY) - rect.top
    if (ds.marqueeDiv) {
      ds.marqueeDiv.style.left = `${x0}px`
      ds.marqueeDiv.style.top = `${y0}px`
      ds.marqueeDiv.style.width = `${x1 - x0}px`
      ds.marqueeDiv.style.height = `${y1 - y0}px`
    }
  }

  // Remove every marquee rectangle (also strays from an interrupted drag).
  const removeMarquees = (): void => {
    container.querySelectorAll('.bf-marquee').forEach((el) => el.remove())
  }

  // `ds` is passed in: onPointerUp clears dragState before finishing (so a throw can't strand it).
  const finishMarquee = (ds: NonNullable<typeof dragState>, e: PointerEvent, toggle: boolean): void => {
    const doc = useStore.getState().doc
    const rect = container.getBoundingClientRect()
    const minX = Math.min(ds.startX, e.clientX) - rect.left
    const maxX = Math.max(ds.startX, e.clientX) - rect.left
    const minY = Math.min(ds.startY, e.clientY) - rect.top
    const maxY = Math.max(ds.startY, e.clientY) - rect.top

    const ids: string[] = []
    for (const id of doc.rootOrder) {
      const node = doc.nodes[id]
      if (!node || node.hidden) continue
      let bb: { min: [number, number, number]; max: [number, number, number] }
      try {
        bb = worldBBox(doc, id)
      } catch (err) {
        console.error(`marquee bbox failed for ${id}`, err)
        continue
      }
      const cx = (bb.min[0] + bb.max[0]) / 2
      const cy = (bb.min[1] + bb.max[1]) / 2
      const cz = (bb.min[2] + bb.max[2]) / 2
      const v = new THREE.Vector3(cx, cy, cz).project(scene.camera) // live (ortho-aware)
      if (!isFinite(v.x) || !isFinite(v.y)) continue
      const px = ((v.x + 1) / 2) * rect.width
      const py = ((1 - v.y) / 2) * rect.height
      if (px >= minX && px <= maxX && py >= minY && py <= maxY) ids.push(id)
    }

    const state = useStore.getState()
    if (toggle) {
      const set = new Set(state.selection)
      for (const id of ids) {
        if (set.has(id)) set.delete(id)
        else set.add(id)
      }
      state.select([...set])
    } else {
      state.select(ids)
    }
    if (ds.marqueeDiv && ds.marqueeDiv.parentElement === container) {
      container.removeChild(ds.marqueeDiv)
    }
  }

  const startMove = (e: PointerEvent): void => {
    const state = useStore.getState()
    const doc = state.doc
    // Move the whole selection (if the clicked mesh is in it), else just it.
    const moveIds =
      dragState?.clickNodeId && state.selection.includes(dragState.clickNodeId)
        ? state.selection
        : dragState?.clickNodeId
          ? [dragState.clickNodeId]
          : []

    // Only move unlocked nodes.
    const movable = moveIds.filter((id) => {
      const n = doc.nodes[id]
      return n && !n.locked
    })
    if (movable.length === 0) return

    // Horizontal plane at the base z of the first movable node.
    const baseNode = doc.nodes[movable[0]]
    const baseZ = baseNode.transform.position[2]
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -baseZ)

    setPointer(e)
    raycaster.setFromCamera(pointer, scene.camera) // live (ortho-aware)
    const hitPoint = new THREE.Vector3()
    raycaster.ray.intersectPlane(plane, hitPoint)

    dragState!.plane = plane
    dragState!.planePoint.copy(hitPoint ?? new THREE.Vector3())
    dragState!.hitPoint.copy(hitPoint ?? new THREE.Vector3())
    dragState!.basePositions = {}
    for (const id of movable) {
      dragState!.basePositions[id] = [...doc.nodes[id].transform.position] as [number, number, number]
    }
    // Geometry-snap targets: snap points of every non-moving, visible, top-level shape.
    dragState!.snapCandidates = doc.settings.snapEnabled
      ? docSnapCandidates(doc, new Set(movable))
      : []
    state.beginInteraction()
    controls.enabled = false
  }

  const updateMove = (e: PointerEvent): void => {
    const ds = dragState!
    if (ds.mode !== 'move') return
    setPointer(e)
    raycaster.setFromCamera(pointer, scene.camera) // live (ortho-aware)
    const cur = new THREE.Vector3()
    if (!raycaster.ray.intersectPlane(ds.plane, cur)) return

    const doc = useStore.getState().doc
    const settings = doc.settings
    let dx = cur.x - ds.hitPoint.x
    let dy = cur.y - ds.hitPoint.y

    // Geometry snap (v1): when the cursor is within SNAP_THRESHOLD_PX (screen)
    // of another node's snap point, the grabbed point lands exactly on that
    // target and geometry snap wins over grid snap.
    let snapped = false
    if (settings.snapEnabled && ds.snapCandidates.length > 0) {
      const rect = canvas.getBoundingClientRect()
      const target = findSnapTarget(
        ds.snapCandidates,
        (p) => {
          const v = new THREE.Vector3(p[0], p[1], p[2]).project(scene.camera)
          return { x: ((v.x + 1) / 2) * rect.width, y: ((1 - v.y) / 2) * rect.height }
        },
        { x: e.clientX - rect.left, y: e.clientY - rect.top },
        SNAP_THRESHOLD_PX,
        (id) => id in ds.basePositions,
      )
      if (target) {
        dx = target.point[0] - ds.hitPoint.x
        dy = target.point[1] - ds.hitPoint.y
        snapped = true
      }
    }

    const step = !snapped && settings.snapEnabled ? settings.gridStep : 0
    const patches: Record<string, PosPatch> = {}
    for (const [id, base] of Object.entries(ds.basePositions)) {
      const node = doc.nodes[id]
      if (!node) continue
      let nx = base[0] + dx
      let ny = base[1] + dy
      if (step > 0) {
        nx = Math.round(nx / step) * step
        ny = Math.round(ny / step) * step
      }
      if (nx !== base[0] || ny !== base[1]) {
        patches[id] = { transform: { position: [nx, ny, base[2]] } }
      }
    }
    if (Object.keys(patches).length > 0) {
      useStore.getState().updateNodes(patches as any)
    }
  }

  const onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return
    // Yield to the edge-pick tool: while picking fillet edges, mesh picking /
    // marquee are suspended (edgePick.ts owns the pointer via capture=true).
    if ((window as any).__bf?.debugEdgePick?.()?.active) return
    if (canvas.contains(e.target as Node) === false) return
    if (isCameraDrag(e)) {
      // Ctrl/⌘-drag orbits (scene.ts); a Ctrl/⌘-click without movement still toggles selection.
      const hits = pickMeshes(e)
      const id = hits[0]?.userData?.nodeId as string | undefined
      ctrlClick = { x: e.clientX, y: e.clientY, nodeId: id ?? null }
      return
    }
    const toggle = e.shiftKey || e.ctrlKey || e.metaKey
    const hits = pickMeshes(e)
    const hit = hits.length > 0 ? hits[0] : null
    const nodeId = hit && hit.userData && hit.userData.nodeId ? (hit.userData.nodeId as string) : null

    if (hit && nodeId) {
      const state = useStore.getState()
      if (toggle) {
        state.toggleSelect(nodeId)
      } else if (!state.selection.includes(nodeId)) {
        state.select([nodeId])
      }
      dragState = {
        mode: 'pending',
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        clickNodeId: nodeId,
        toggle,
        marqueeDiv: null,
        basePositions: {},
        plane: new THREE.Plane(new THREE.Vector3(0, 0, 1), 0),
        planePoint: new THREE.Vector3(),
        hitPoint: new THREE.Vector3(),
        snapCandidates: [],
      }
      controls.enabled = false
    } else {
      // Empty space: pending marquee (clear selection on release if no move).
      dragState = {
        mode: 'pending',
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        clickNodeId: null,
        toggle,
        marqueeDiv: null,
        basePositions: {},
        plane: new THREE.Plane(new THREE.Vector3(0, 0, 1), 0),
        planePoint: new THREE.Vector3(),
        hitPoint: new THREE.Vector3(),
        snapCandidates: [],
      }
      controls.enabled = false
    }
  }

  const onPointerMoveDrag = (e: PointerEvent): void => {
    const ds = dragState
    if (!ds) return
    const dist = Math.hypot(e.clientX - ds.startX, e.clientY - ds.startY)
    if (ds.mode === 'pending' && dist > DRAG_THRESHOLD) {
      if (ds.clickNodeId) {
        ds.mode = 'move'
        startMove(e)
      } else {
        ds.mode = 'marquee'
        startMarquee(e, ds.toggle)
      }
    }
    if (ds.mode === 'marquee') updateMarquee(e)
    if (ds.mode === 'move') updateMove(e)
  }

  const onBlur = (): void => {
    if (dragState?.mode === 'move') useStore.getState().endInteraction()
    dragState = null
    removeMarquees()
    controls.enabled = true
  }

  let ctrlClick: { x: number; y: number; nodeId: string | null } | null = null

  const onPointerUp = (e: PointerEvent): void => {
    if (ctrlClick) {
      const c = ctrlClick
      ctrlClick = null
      if (c.nodeId && Math.hypot(e.clientX - c.x, e.clientY - c.y) <= DRAG_THRESHOLD) {
        useStore.getState().toggleSelect(c.nodeId)
      }
    }
    const ds = dragState
    if (!ds) return
    dragState = null
    if (ds.mode === 'pending') {
      // No movement: click behavior.
      if (ds.clickNodeId) {
        // Selection already applied on pointerdown.
      } else {
        useStore.getState().clearSelection()
      }
    } else if (ds.mode === 'marquee') {
      try { finishMarquee(ds, e, ds.toggle) } finally { removeMarquees() }
    } else if (ds.mode === 'move') {
      useStore.getState().endInteraction()
    }
    controls.enabled = true
  }

  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointermove', onPointerMoveDrag)
  // Listen on window: releasing over a panel/overlay (or outside the window) must still end the drag.
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerUp)
  window.addEventListener('blur', onBlur)

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    canvas.removeEventListener('pointerdown', onPointerDown)
    canvas.removeEventListener('pointermove', onPointerMove)
    canvas.removeEventListener('pointermove', onPointerMoveDrag)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerUp)
    window.removeEventListener('blur', onBlur)
    removeMarquees()
  }

  return { dispose }
}
