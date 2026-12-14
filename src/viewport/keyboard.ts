// CanCAD viewport — global keyboard shortcuts.
import * as THREE from 'three'
import { useStore } from '../model/store'
import { worldBBox } from '../geometry/evaluate'
import type { Vec3 } from '../model/types'
import type { ViewportScene } from './scene'

// Patch carrying only a partial transform (NodePatch's union is stricter than
// this store action needs at the call site).
type PosPatch = { transform: { position: Vec3 } }

const DEG2RAD = Math.PI / 180

export interface ViewportKeyboard {
  dispose(): void
}

function isEditingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true
}

function selectionWorldBox(ids: string[]): THREE.Box3 | null {
  const doc = useStore.getState().doc
  const box = new THREE.Box3()
  let any = false
  for (const id of ids) {
    const node = doc.nodes[id]
    if (!node) continue
    try {
      const bb = worldBBox(doc, id)
      box.expandByPoint(new THREE.Vector3(bb.min[0], bb.min[1], bb.min[2]))
      box.expandByPoint(new THREE.Vector3(bb.max[0], bb.max[1], bb.max[2]))
      any = true
    } catch (err) {
      console.error(`keyboard bbox failed for ${id}`, err)
    }
  }
  return any ? box : null
}

export function createKeyboard(scene: ViewportScene): ViewportKeyboard {
  const onKeyDown = (e: KeyboardEvent): void => {
    if (isEditingTarget(e.target)) return
    const store = useStore.getState()
    const doc = store.doc
    const ctrl = e.ctrlKey || e.metaKey
    const key = e.key
    const step = doc.settings.gridStep
    const sel = store.selection

    // Arrow-key nudge: X/Y in world axes; Ctrl/Shift+Up/Down = Z / 10×.
    const arrow = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)
    if (arrow && !ctrl) {
      e.preventDefault()
      if (sel.length === 0) return
      const mult = e.shiftKey ? 10 : 1
      let dx = 0, dy = 0, dz = 0
      if (key === 'ArrowLeft') dx = -step * mult
      if (key === 'ArrowRight') dx = step * mult
      if (key === 'ArrowUp') dy = step * mult
      if (key === 'ArrowDown') dy = -step * mult
      const patches: Record<string, PosPatch> = {}
      for (const id of sel) {
        const n = doc.nodes[id]
        if (!n || n.locked) continue
        const p = n.transform.position
        patches[id] = { transform: { position: [p[0] + dx, p[1] + dy, p[2] + dz] } }
      }
      if (Object.keys(patches).length > 0) store.updateNodes(patches as any)
      return
    }
    if (arrow && ctrl) {
      // Ctrl/Shift+Up/Down nudges Z.
      e.preventDefault()
      if (sel.length === 0) return
      const mult = e.shiftKey ? 10 : 1
      const dz = key === 'ArrowUp' ? step * mult : key === 'ArrowDown' ? -step * mult : 0
      if (dz === 0) return
      const patches: Record<string, PosPatch> = {}
      for (const id of sel) {
        const n = doc.nodes[id]
        if (!n || n.locked) continue
        const p = n.transform.position
        patches[id] = { transform: { position: [p[0], p[1], p[2] + dz] } }
      }
      if (Object.keys(patches).length > 0) store.updateNodes(patches as any)
      return
    }

    if (ctrl && (key.toLowerCase() === 'z' || key.toLowerCase() === 'y')) {
      e.preventDefault()
      if (e.shiftKey && key.toLowerCase() === 'z') store.redo()
      else if (key.toLowerCase() === 'z' && !e.shiftKey) store.undo()
      else if (key.toLowerCase() === 'y') store.redo()
      return
    }
    if (ctrl && key.toLowerCase() === 'd') {
      e.preventDefault()
      store.duplicateSelected()
      return
    }
    if (ctrl && key.toLowerCase() === 'c') {
      store.copy()
      return
    }
    if (ctrl && key.toLowerCase() === 'v') {
      store.paste()
      return
    }
    if (ctrl && key.toLowerCase() === 'g') {
      if (e.shiftKey) store.ungroup()
      else store.group()
      return
    }
    if (ctrl && key.toLowerCase() === 'a') {
      e.preventDefault()
      store.select([...doc.rootOrder])
      return
    }

    switch (key) {
      case 'Delete':
      case 'Backspace':
        e.preventDefault()
        store.deleteSelected()
        break
      case 'h':
      case 'H':
        if (sel.length > 0) {
          const first = doc.nodes[sel[0]]
          const newVal = !(first && first.hole)
          store.setHole(newVal)
        }
        break
      case 'Escape':
        store.clearSelection()
        break
      case 'f':
      case 'F': {
        const box = sel.length > 0 ? selectionWorldBox(sel) : null
        if (box && !box.isEmpty()) scene.fitToBox(box)
        else scene.fitToBox(new THREE.Box3().setFromObject(scene.objectsRoot))
        break
      }
      case 'o':
      case 'O':
        scene.toggleProjection()
        break
      case 'd':
      case 'D': {
        if (sel.length === 0) break
        const bboxes: Record<string, { min: [number, number, number]; max: [number, number, number] }> = {}
        for (const id of sel) {
          try {
            bboxes[id] = worldBBox(doc, id)
          } catch (err) {
            console.error(`drop bbox failed for ${id}`, err)
          }
        }
        store.dropToWorkplane(bboxes)
        break
      }
      case 'w':
      case 'W':
        // Workplane tool toggle (W was the gizmo-move key; gizmo is unused now).
        ;(window as any).__bf.setWorkplaneTool?.(!((window as any).__bf.debugWorkplane?.()?.active ?? false))
        break
      case 's':
      case 'S':
        // Sketch tool toggle. While it is active the tool captures its own
        // keys (L/R/C sub-tools, Enter finish, Esc cancel) in a capture-phase
        // listener, so only the toggle lives here.
        if (!ctrl) {
          ;(window as any).__bf.setSketchTool?.(!((window as any).__bf.debugSketch?.()?.active ?? false))
        }
        break
      case 'g':
      case 'G':
        ;(window as any).__bfSetGizmoMode?.('translate')
        break
      case 'e':
      case 'E':
        ;(window as any).__bfSetGizmoMode?.('rotate')
        break
      case 'r':
      case 'R':
        // Toggle ruler visibility (default visible; stored in localStorage).
        ;(window as any).__bf.setRulerTool?.(!((window as any).__bf.debugRuler?.()?.active ?? true))
        break
    }
  }

  window.addEventListener('keydown', onKeyDown)
  return {
    dispose: () => window.removeEventListener('keydown', onKeyDown),
  }
}
