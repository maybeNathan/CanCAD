// BoolForge viewport — TransformControls gizmo on a proxy object.
// Kept for API compatibility (setMode / dispose); the viewport now uses one
// consistent handle UI everywhere (see handles.ts): single shapes get
// resize/rotate/lift handles, groups and multi-selections get corner +
// height handles on their combined world bbox. The gizmo therefore never
// attaches, and group MOVE is done by dragging on the workplane (selection.ts).
import * as THREE from 'three'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import { useStore } from '../model/store'
import type { ViewportScene } from './scene'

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
  let disposed = false

  // Never attach: selection changes are ignored on purpose.
  const unsub = useStore.subscribe(() => {
    // no-op — handles.ts owns the viewport handle UI now
  })

  const setMode = (mode: 'translate' | 'rotate'): void => {
    transform.setMode(mode)
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    unsub()
    transform.detach()
    threeScene.remove(transform)
    transform.dispose()
  }

  return { setMode, dispose }
}
