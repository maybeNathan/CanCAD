// BoolForge viewport — Ruler tool (Tinkercad's ruler).
// Active via the toolbar button or the R key (exposed as __bf.setRulerTool).
// While active, the next click places the ruler ORIGIN on the workplane or on a
// surface hit. Once placed, if exactly one object is selected we draw dimension
// lines from the origin along world X and Y to the object's world-bbox nearest
// edges, plus editable W/D/H labels. Clicking a distance label opens an inline
// input: Enter moves (X/Y) or resizes (W/D/H) the object to that exact value.
// Escape or clicking the Ruler button again removes the ruler.
import { isCameraDrag } from './scene'
import * as THREE from 'three'
import { useStore } from '../model/store'
import { worldBBox } from '../geometry/evaluate'
import { eulerToQuat } from '../model/ops'
import type { Vec3 } from '../model/types'
import type { ViewportScene } from './scene'

const LINE_COLOR = 0x1e88ff
const LABEL_BG = 'rgba(30,136,255,0.95)'
const MIN_SIZE = 1

function fmt(v: number): string {
  return (Math.round(v * 100) / 100).toString()
}

export interface ViewportRuler {
  setActive(active: boolean): void
  isActive(): boolean
  /** Placed origin (world) or null. */
  getOrigin(): Vec3 | null
  dispose(): void
}

export function createRuler(scene: ViewportScene): ViewportRuler {
  const { canvas, overlayRoot } = scene
  const container = canvas.parentElement as HTMLElement
  const raycaster = new THREE.Raycaster()

  let disposed = false
  let active = false
  let origin: THREE.Vector3 | null = null

  // ---------- 3D lines (dimension + ticks) ----------
  const lineGroup = new THREE.Group()
  lineGroup.name = 'rulerLines'
  lineGroup.visible = false
  overlayRoot.add(lineGroup)

  const lineMat = new THREE.LineBasicMaterial({ color: LINE_COLOR, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false })

  // Two dimension lines (X and Y) drawn from origin to the nearest bbox edge.
  const mkLine = (): THREE.Line => {
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()])
    const line = new THREE.Line(geo, lineMat)
    line.renderOrder = 940
    line.raycast = () => {}
    line.visible = false
    lineGroup.add(line)
    return line
  }
  const lineX = mkLine()
  const lineY = mkLine()

  // ---------- Origin marker (small cross on the workplane) ----------
  const markerGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-3, 0, 0), new THREE.Vector3(3, 0, 0),
    new THREE.Vector3(0, -3, 0), new THREE.Vector3(0, 3, 0),
  ])
  const marker = new THREE.LineSegments(markerGeo, new THREE.LineBasicMaterial({ color: 0xff8a3c, depthTest: false }))
  marker.renderOrder = 941
  marker.raycast = () => {}
  marker.visible = false
  overlayRoot.add(marker)

  // ---------- HTML labels ----------
  const makeLabel = (): HTMLDivElement => {
    const div = document.createElement('div')
    div.style.cssText =
      `position:absolute;pointer-events:auto;background:${LABEL_BG};color:#fff;` +
      'font:600 11px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:2px 6px;' +
      'border-radius:3px;white-space:nowrap;transform:translate(-50%,-50%);user-select:none;z-index:20;display:none;cursor:text'
    container.appendChild(div)
    return div
  }
  const labelX = makeLabel()
  const labelY = makeLabel()
  const labelW = makeLabel()
  const labelD = makeLabel()
  const labelH = makeLabel()
  const labels = [labelX, labelY, labelW, labelD, labelH]

  const hideAll = (): void => {
    for (const l of labels) l.style.display = 'none'
    lineX.visible = false
    lineY.visible = false
    marker.visible = false
    lineGroup.visible = false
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
  let inputLabel: HTMLDivElement | null = null

  const openInput = (label: HTMLDivElement, value: number, apply: (v: number) => void): void => {
    inputDiv.style.display = 'block'
    inputDiv.style.left = `${label.offsetLeft - 34}px`
    inputDiv.style.top = `${label.offsetTop + 14}px`
    inputEl.value = String(Math.round(value * 100) / 100)
    inputApply = apply
    inputLabel = label
    inputEl.focus()
    inputEl.select()
  }
  const closeInput = (): void => {
    inputDiv.style.display = 'none'
    inputApply = null
    inputLabel = null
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
  // (no window capture listener: stopping propagation there kept keys from ever reaching inputEl;
  //  keyboard.ts already ignores keys typed into inputs)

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

  const setLine = (line: THREE.Line, a: THREE.Vector3, b: THREE.Vector3): void => {
    const pos = line.geometry.attributes.position as THREE.BufferAttribute
    pos.setXYZ(0, a.x, a.y, a.z)
    pos.setXYZ(1, b.x, b.y, b.z)
    pos.needsUpdate = true
    line.visible = true
  }

  // ---------- Placement ----------
  const pointerNDC = (e: PointerEvent): THREE.Vector2 => {
    const rect = canvas.getBoundingClientRect()
    return new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
  }

  const placeAt = (e: PointerEvent): void => {
    const ndc = pointerNDC(e)
    raycaster.setFromCamera(ndc, scene.camera)
    // Prefer a surface hit; fall back to the workplane (z = 0).
    const hits = raycaster.intersectObjects(scene.objectsRoot.children, false)
    for (const hit of hits) {
      const obj = hit.object as THREE.Mesh
      if (obj.isMesh) {
        origin = hit.point.clone()
        applyVisibility()
        return
      }
    }
    const p = new THREE.Vector3()
    if (raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), p)) {
      origin = p.clone()
      applyVisibility()
    }
  }

  // ---------- Interaction (capture=true) ----------
  let downPos: { x: number; y: number } | null = null

  const onPointerDown = (e: PointerEvent): void => {
    if (!active || e.button !== 0) return
    if (isCameraDrag(e)) return // Ctrl-drag = camera
    // If editing a label, let the input handle it.
    if (document.activeElement === inputEl) return
    downPos = { x: e.clientX, y: e.clientY }
    e.stopImmediatePropagation()
    e.preventDefault()
  }

  const onPointerUp = (e: PointerEvent): void => {
    if (!active || e.button !== 0 || !downPos) return
    const wasClick = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) < 4
    downPos = null
    if (!wasClick) return
    if (document.activeElement === inputEl) { closeInput(); return }
    placeAt(e)
  }

  canvas.addEventListener('pointerdown', onPointerDown, true)
  canvas.addEventListener('pointerup', onPointerUp, true)

  // ---------- Refresh (selection / doc changes) ----------
  const refresh = (): void => {
    if (!origin) { hideAll(); return }
    marker.visible = true
    marker.position.copy(origin)
    lineGroup.visible = true

    const store = useStore.getState()
    const sel = store.selection
    if (sel.length !== 1) {
      hideAll()
      marker.visible = true
      marker.position.copy(origin)
      lineGroup.visible = true
      scene.requestRender()
      return
    }
    const id = sel[0]
    const node = store.doc.nodes[id]
    if (!node || node.type !== 'shape' || node.hidden) {
      marker.visible = true
      marker.position.copy(origin)
      lineGroup.visible = true
      scene.requestRender()
      return
    }

    let bb: { min: Vec3; max: Vec3 }
    try {
      bb = worldBBox(store.doc, id)
    } catch {
      marker.visible = true
      lineGroup.visible = true
      scene.requestRender()
      return
    }

    const O = origin
    // Nearest edges along X and Y.
    const xNearest = bb.min[0] // Tinkercad: measure to the object's min edge (signed)
    const yNearest = bb.min[1]
    const distX = xNearest - O.x
    const distY = yNearest - O.y
    const zCenter = (bb.min[2] + bb.max[2]) / 2

    // Dimension lines.
    setLine(lineX, O, new THREE.Vector3(xNearest, O.y, O.z))
    setLine(lineY, O, new THREE.Vector3(O.x, yNearest, O.z))

    // Labels at the line midpoints.
    showLabel(labelX, new THREE.Vector3((O.x + xNearest) / 2, O.y, O.z), `X ${fmt(distX)}`)
    showLabel(labelY, new THREE.Vector3(O.x, (O.y + yNearest) / 2, O.z), `Y ${fmt(distY)}`)

    // W/D/H labels — laid out so they never overlap:
    //   W: near the center (z-center), along the width (X) edge
    //   D: near the center (z-center), offset along the depth (Y) edge — screen-space separation from W
    //   H: next to the vertical (Z) edge at (bb.min[0], bb.min[1], zCenter) — vertically separated from W/D
    const w = bb.max[0] - bb.min[0]
    const d = bb.max[1] - bb.min[1]
    const h = bb.max[2] - bb.min[2]
    const centerW = new THREE.Vector3((bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2, zCenter)
    const centerD = new THREE.Vector3((bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2 + d * 0.5 + 2, zCenter)
    const centerH = new THREE.Vector3(bb.min[0], bb.min[1], zCenter)
    showLabel(labelW, centerW, `W ${fmt(w)}`)
    showLabel(labelD, centerD, `D ${fmt(d)}`)
    showLabel(labelH, centerH, `H ${fmt(h)}`)

    scene.requestRender()
  }

  // Label click handlers → inline input.
  const applyPatch = (patch: Partial<{ position: Vec3; size: Vec3 }>): void => {
    const store = useStore.getState()
    if (store.selection.length !== 1) return
    const id = store.selection[0]
    const node = store.doc.nodes[id]
    if (!node) return
    const p: Record<string, unknown> = {}
    if (patch.position) p.transform = { ...node.transform, position: patch.position }
    if (patch.size) p.size = patch.size
    store.updateNode(id, p as any)
  }

  const bindLabel = (label: HTMLDivElement, value: () => number, apply: (v: number) => void): void => {
    label.onclick = (ev) => {
      ev.stopPropagation()
      openInput(label, value(), apply)
    }
  }

  const bindLabels = (): void => {
    const store = useStore.getState()
    if (store.selection.length !== 1) return
    const id = store.selection[0]
    const node = store.doc.nodes[id]
    if (!node || node.type !== 'shape') return

    // X distance (signed, ruler origin → object's min X edge); editing moves the object.
    bindLabel(labelX, () => {
      const O = origin!
      const bb = worldBBox(store.doc, id)
      return bb.min[0] - O.x
    }, (v) => {
      const O = origin!
      const bb = worldBBox(store.doc, id)
      const shift = (O.x + v) - bb.min[0]
      applyPatch({ position: [node.transform.position[0] + shift, node.transform.position[1], node.transform.position[2]] })
    })

    // Y distance → move object in Y.
    bindLabel(labelY, () => {
      const O = origin!
      const bb = worldBBox(store.doc, id)
      return bb.min[1] - O.y
    }, (v) => {
      const O = origin!
      const bb = worldBBox(store.doc, id)
      const shift = (O.y + v) - bb.min[1]
      applyPatch({ position: [node.transform.position[0], node.transform.position[1] + shift, node.transform.position[2]] })
    })

    // W/D/H → resize in world axes (applied as a local rotation of the delta).
    const applySizeDelta = (delta: Vec3): void => {
      const q = eulerToQuat(node.transform.rotation)
      const localDelta = new THREE.Vector3(delta[0], delta[1], delta[2]).applyQuaternion(q.clone().invert())
      applyPatch({ size: [
        Math.max(MIN_SIZE, node.size[0] + localDelta.x),
        Math.max(MIN_SIZE, node.size[1] + localDelta.y),
        Math.max(MIN_SIZE, node.size[2] + localDelta.z),
      ] })
    }
    bindLabel(labelW, () => worldBBox(store.doc, id).max[0] - worldBBox(store.doc, id).min[0], (v) => {
      const bb = worldBBox(store.doc, id)
      applySizeDelta([v - (bb.max[0] - bb.min[0]), 0, 0])
    })
    bindLabel(labelD, () => worldBBox(store.doc, id).max[1] - worldBBox(store.doc, id).min[1], (v) => {
      const bb = worldBBox(store.doc, id)
      applySizeDelta([0, v - (bb.max[1] - bb.min[1]), 0])
    })
    bindLabel(labelH, () => worldBBox(store.doc, id).max[2] - worldBBox(store.doc, id).min[2], (v) => {
      const bb = worldBBox(store.doc, id)
      applySizeDelta([0, 0, v - (bb.max[2] - bb.min[2])])
    })
  }
  bindLabels()

  const applyVisibility = (): void => {
    if (origin) {
      marker.visible = true
      marker.position.copy(origin)
      lineGroup.visible = true
    } else {
      hideAll()
    }
    refresh()
  }

  // Refresh when the selection or doc changes.
  let unsub: (() => void) | null = null
  if (useStore.subscribe) {
    unsub = useStore.subscribe(() => { bindLabels(); if (origin) refresh() }) // rebind: label closures capture the current selection + doc
  }

  const setActive = (v: boolean): void => {
    active = v
    canvas.style.cursor = v ? 'crosshair' : ''
    if (!v) {
      origin = null
      hideAll()
    }
    scene.requestRender()
  }

  const getOrigin = (): Vec3 | null => (origin ? [origin.x, origin.y, origin.z] : null)

  // ---------- Debug hooks ----------
  ;(window as any).__bf = (window as any).__bf ?? {}
  ;(window as any).__bf.debugRuler = (): { active: boolean; origin: Vec3 | null } => ({ active, origin: getOrigin() })
  ;(window as any).__bf.setRulerTool = (v: boolean) => setActive(v)
  // E2E: place the ruler origin at a specific world point.
  ;(window as any).__bf.debugPlaceRuler = (x: number, y: number, z: number) => {
    origin = new THREE.Vector3(x, y, z)
    applyVisibility()
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    canvas.removeEventListener('pointerdown', onPointerDown, true)
    canvas.removeEventListener('pointerup', onPointerUp, true)
    if (unsub) unsub()
    for (const l of labels) l.remove()
    inputDiv.remove()
    overlayRoot.remove(lineGroup)
    overlayRoot.remove(marker)
    lineMat.dispose()
    marker.geometry.dispose()
    ;(marker.material as THREE.Material).dispose()
    lineX.geometry.dispose()
    lineY.geometry.dispose()
    markerGeo.dispose()
    delete (window as any).__bf.debugRuler
    delete (window as any).__bf.setRulerTool
    delete (window as any).__bf.debugPlaceRuler
  }

  return { setActive, isActive: () => active, getOrigin, dispose }
}
