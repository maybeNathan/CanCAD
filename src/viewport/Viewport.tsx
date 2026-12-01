// BoolForge viewport — React wrapper that mounts scene + sync + selection +
// gizmo + keyboard + handles + view cube into a div filling its parent.
import React, { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { useStore } from '../model/store'
import { createViewportScene, type ViewName } from './scene'
import { createSync } from './sync'
import { createSelection } from './selection'
import { createGizmo } from './gizmo'
import { createKeyboard } from './keyboard'
import { createHandles, groupWorldBBox } from './handles'
import { createDropHandlers } from './drop'
import { createViewCube, type ViewCubeHandle } from './ViewCube'

const BTN_STYLE: React.CSSProperties = {
  width: 100,
  height: 24,
  fontSize: 11,
  fontWeight: 600,
  lineHeight: '22px',
  border: '1px solid #dde3ea',
  borderRadius: 4,
  background: '#fff',
  color: '#2d3748',
  cursor: 'pointer',
  padding: 0,
}

export default function Viewport() {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const settings = useStore((s) => s.doc.settings)
  const [sceneApi, setSceneApi] = useState<ReturnType<typeof createViewportScene> | null>(null)
  const [ortho, setOrtho] = useState(false)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const initialSettings = useStore.getState().doc.settings
    const scene = createViewportScene(container, initialSettings)
    const sync = createSync(scene)
    const selection = createSelection(scene)
    const gizmo = createGizmo(scene)
    const keyboard = createKeyboard(scene)
    // Handles must be created after selection so its pointerdown listener is
    // registered first; handles use capture=true and stopPropagation, so they
    // always win over mesh picking / marquee.
    const handles = createHandles(scene)
    const dropHandlers = createDropHandlers(scene)
    const viewCube = createViewCube(scene, container)
    const containerEl = container
    containerEl.addEventListener('dragover', dropHandlers.onDragOver)
    containerEl.addEventListener('drop', dropHandlers.onDrop)
    ;(window as any).__bfSetGizmoMode = (mode: 'translate' | 'rotate') => gizmo.setMode(mode)
    // Expose the scene so App's quick-add buttons can call placeNewShape, and
    // bind __bf.setView directly onto the live object (the module-level literal
    // in App.tsx is replaced on remount).
    ;(window as any).__bf = (window as any).__bf ?? {}
    ;(window as any).__bf.viewportScene = scene
    ;(window as any).__bf.setViewport = (v: string) => scene.setView(v as ViewName)
    ;(window as any).__bfViewportSetView = (window as any).__bf.setViewport
    // Thumbnail capture for the autosave hook / Designs dashboard:
    // render synchronously, then grab the drawing buffer in the same tick
    // (renderer has preserveDrawingBuffer: true).
    ;(window as any).__bf.captureThumbnail = (): string | null => {
      try {
        const cam = (scene as any).camera as THREE.Camera
        scene.renderer.render(scene.scene, cam)
        return scene.renderer.domElement.toDataURL('image/png')
      } catch {
        return null
      }
    }
    // Debug hook: view-cube screen rect + per-face screen centers (canvas-relative).
    ;(window as any).__bf.debugViewCube = (): {
      cube: { x: number; y: number; width: number; height: number }
      faces: Record<string, [number, number] | null>
      internals?: unknown
    } => ({
      cube: viewCube.getScreenPos(),
      faces: {
        top: viewCube.getFaceCenter('top'),
        bottom: viewCube.getFaceCenter('bottom'),
        front: viewCube.getFaceCenter('front'),
        back: viewCube.getFaceCenter('back'),
        left: viewCube.getFaceCenter('left'),
        right: viewCube.getFaceCenter('right'),
      },
      internals: viewCube.debugInternals(),
    })
    // Debug hook: combined world bbox of the current selection (for group
    // resize e2e). Uses the same evaluation path the handles use.
    ;(window as any).__bf.groupBox = (): { min: [number, number, number]; max: [number, number, number] } | null => {
      const s = useStore.getState()
      if (s.selection.length === 0) return null
      return groupWorldBBox(s.doc, s.selection)
    }

    setSceneApi(scene)
    return () => {
      sync.dispose()
      selection.dispose()
      gizmo.dispose()
      keyboard.dispose()
      handles.dispose()
      viewCube.dispose()
      containerEl.removeEventListener('dragover', dropHandlers.onDragOver)
      containerEl.removeEventListener('drop', dropHandlers.onDrop)
      delete (window as any).__bfSetGizmoMode
      delete (window as any).__bfViewportSetView
      delete (window as any).__bf.setViewport
      delete (window as any).__bf.viewportScene
      delete (window as any).__bf.debugViewCube
      delete (window as any).__bf.groupBox
      scene.dispose()
      setSceneApi(null)
    }
  }, [])

  // Track settings changes for the bottom-left overlay.
  const gridStep = settings.gridStep

  const handleToggleProjection = () => {
    if (!sceneApi) return
    sceneApi.toggleProjection()
    setOrtho(sceneApi.isOrtho())
  }

  const handleFitAll = () => {
    if (!sceneApi) return
    // Frame all objects with margin (F does the same for the selection).
    sceneApi.fitToBox(new THREE.Box3().setFromObject(sceneApi.objectsRoot))
  }

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
      <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />

      {/* Bottom-left: units + snap info */}
      <div
        style={{
          position: 'absolute',
          left: 12,
          bottom: 12,
          padding: '4px 10px',
          background: 'rgba(255,255,255,0.85)',
          borderRadius: 6,
          fontSize: 11,
          color: '#4a5568',
          pointerEvents: 'none',
          userSelect: 'none',
          boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
        }}
      >
        Units: mm · Snap: {gridStep} mm
      </div>

      {/* Top-right: Home / Fit all / Projection — compact stack directly
          beneath the navigation cube (which the ViewCube module inserts at
          top:12, right:12, 100 px tall). */}
      <div
        style={{
          position: 'absolute',
          top: 118,
          right: 12,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'stretch',
          gap: 4,
          width: 100,
          pointerEvents: 'auto',
          zIndex: 10,
        }}
      >
        <button className="bf-vc-btn" style={BTN_STYLE} onClick={() => sceneApi?.setView('home')} title="Home view">
          Home
        </button>
        <button className="bf-vc-btn" style={BTN_STYLE} onClick={handleFitAll} title="Fit all (F)">
          Fit all
        </button>
        <button
          className={`bf-vc-btn${ortho ? ' active' : ''}`}
          style={{ ...BTN_STYLE, background: ortho ? '#1e88ff' : '#fff', color: ortho ? '#fff' : '#2d3748', borderColor: ortho ? '#1e88ff' : '#dde3ea' }}
          onClick={handleToggleProjection}
          title="Toggle Perspective / Orthographic (O)"
        >
          {ortho ? 'Ortho' : 'Perspective'}
        </button>
      </div>
    </div>
  )
}
