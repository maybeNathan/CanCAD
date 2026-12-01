// BoolForge viewport — TransformControls gizmo on a proxy object for the
// single selected node. Translate / rotate with grid snap; writes back to the
// store with begin/end interaction so one drag = one undo step.
import * as THREE from 'three'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import { useStore } from '../model/store'
import { worldBBox } from '../geometry/evaluate'
import { quatToEuler } from '../model/ops'
import type { ViewportScene } from './scene'

const DEG2RAD = Math.PI / 180

export interface ViewportGizmo {
  setMode(mode: 'translate' | 'rotate'): void
  dispose(): void
}

export function createGizmo(scene: ViewportScene): ViewportGizmo {
  const { scene: threeScene, camera, controls } = scene
  const transform = new TransformControls(camera, scene.canvas)
  threeScene.add(transform)
  transform.setSize(0.75)

  const proxy = new THREE.Object3D()
  scene.scene.add(proxy) // proxy must live in the scene graph for TransformControls
  let attachedId: string | null = null
  let disposed = false
  let dragging = false

  // Base transform captured when attach() runs; objectChange writes
  // proxy.base + (proxy.current − proxy.base) back to the node.
  const basePos = new THREE.Vector3()
  const baseQuat = new THREE.Quaternion()

  const docSettings = (): { gridStep: number; rotateStep: number; snapEnabled: boolean } => {
    const s = useStore.getState().doc.settings
    return { gridStep: s.gridStep, rotateStep: s.rotateStep, snapEnabled: s.snapEnabled }
  }

  const applySnap = (): void => {
    const { gridStep, rotateStep, snapEnabled } = docSettings()
    transform.setTranslationSnap(snapEnabled ? gridStep : null)
    transform.setRotationSnap(snapEnabled ? rotateStep * DEG2RAD : null)
    transform.setScaleSnap(null)
  }

  const detach = (): void => {
    transform.detach()
    attachedId = null
    proxy.position.set(0, 0, 0)
    proxy.quaternion.identity()
  }

  // Place the proxy at the selection's world bbox bottom-center.
  const attachToNode = (id: string): void => {
    const doc = useStore.getState().doc
    const node = doc.nodes[id]
    if (!node) return
    try {
      const bb = worldBBox(doc, id)
      proxy.position.set(
        (bb.min[0] + bb.max[0]) / 2,
        (bb.min[1] + bb.max[1]) / 2,
        bb.min[2],
      )
    } catch (err) {
      console.error(`gizmo bbox failed for ${id}`, err)
      proxy.position.set(...node.transform.position)
    }
    proxy.quaternion.identity()
    proxy.updateMatrixWorld(true)
    transform.attach(proxy)
    attachedId = id
    basePos.copy(proxy.position)
    baseQuat.copy(proxy.quaternion)
    applySnap()
    scene.requestRender()
  }

  const onDraggingChanged = (e: any): void => {
    const value = e.value === true
    dragging = value
    controls.enabled = !value
    if (value) {
      // Capture base at drag start (proxy may have moved since attach).
      basePos.copy(proxy.position)
      baseQuat.copy(proxy.quaternion)
      useStore.getState().beginInteraction()
    } else if (dragging && attachedId) {
      // Final write-back is done in objectChange; just close the interaction.
      useStore.getState().endInteraction()
    }
  }
  transform.addEventListener('dragging-changed', onDraggingChanged)

  const onObjectChange = (): void => {
    if (!attachedId || !dragging) return
    const doc = useStore.getState().doc
    const node = doc.nodes[attachedId]
    if (!node || node.locked) return

    const newPos: [number, number, number] = [
      basePos.x + (proxy.position.x - basePos.x),
      basePos.y + (proxy.position.y - basePos.y),
      basePos.z + (proxy.position.z - basePos.z),
    ]
    // Round to avoid float noise.
    for (let i = 0; i < 3; i++) newPos[i] = Math.round(newPos[i] * 1e6) / 1e6

    const q = baseQuat.clone().multiply(proxy.quaternion.clone())
    const rot = quatToEuler(q)

    useStore.getState().updateNode(attachedId, {
      transform: { position: newPos, rotation: rot },
    })
  }
  transform.addEventListener('objectChange', onObjectChange)

  // Keep the gizmo attached — but only for a single selected GROUP.
  // Tinkercad-style: a lone shape gets resize/rotate/lift handles instead of
  // an XYZ arrow gizmo (see handles.ts); groups have no handles yet, so they
  // keep the gizmo.
  const unsub = useStore.subscribe(() => {
    if (disposed) return
    const state = useStore.getState()
    const sel = state.selection
    if (sel.length !== 1) {
      if (attachedId) detach()
      return
    }
    const id = sel[0]
    const node = state.doc.nodes[id]
    if (!node || node.type !== 'group') {
      if (attachedId) detach()
      return
    }
    if (attachedId !== id) {
      attachToNode(id)
    }
    applySnap()
  })
  // Initial attach (groups only — shapes use resize/rotate/lift handles).
  const initialSel = useStore.getState().selection
  const initialNode = initialSel.length === 1 ? useStore.getState().doc.nodes[initialSel[0]] : null
  if (initialNode && initialNode.type === 'group') attachToNode(initialSel[0])

  const setMode = (mode: 'translate' | 'rotate'): void => {
    transform.setMode(mode)
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    unsub()
    transform.removeEventListener('dragging-changed', onDraggingChanged)
    transform.removeEventListener('objectChange', onObjectChange)
    transform.detach()
    threeScene.remove(transform)
    transform.dispose()
  }

  return { setMode, dispose }
}
