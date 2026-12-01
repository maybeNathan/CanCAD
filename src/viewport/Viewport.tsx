// BoolForge viewport — React wrapper that mounts scene + sync + selection +
// gizmo + keyboard into a div filling its parent.
import React, { useEffect, useRef, useState } from 'react'
import { useStore } from '../model/store'
import { createViewportScene, type ViewName } from './scene'
import { createSync } from './sync'
import { createSelection } from './selection'
import { createGizmo } from './gizmo'
import { createKeyboard } from './keyboard'
import { createHandles } from './handles'
import { createDropHandlers } from './drop'

const VIEW_BUTTONS: Array<{ name: ViewName; label: string }> = [
  { name: 'home', label: 'Home' },
  { name: 'top', label: 'Top' },
  { name: 'front', label: 'Front' },
  { name: 'right', label: 'Right' },
]

export default function Viewport() {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const settings = useStore((s) => s.doc.settings)
  const [sceneApi, setSceneApi] = useState<ReturnType<typeof createViewportScene> | null>(null)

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

    setSceneApi(scene)
    return () => {
      sync.dispose()
      selection.dispose()
      gizmo.dispose()
      keyboard.dispose()
      handles.dispose()
      containerEl.removeEventListener('dragover', dropHandlers.onDragOver)
      containerEl.removeEventListener('drop', dropHandlers.onDrop)
      delete (window as any).__bfSetGizmoMode
      delete (window as any).__bfViewportSetView
      delete (window as any).__bf.setViewport
      delete (window as any).__bf.viewportScene
      scene.dispose()
      setSceneApi(null)
    }
  }, [])

  // Track settings changes for the bottom-left overlay.
  const gridStep = settings.gridStep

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

      {/* Top-right: view selector */}
      <div
        style={{
          position: 'absolute',
          top: 12,
          right: 12,
          display: 'flex',
          gap: 4,
          background: 'rgba(255,255,255,0.85)',
          padding: 4,
          borderRadius: 6,
          boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
        }}
      >
        {VIEW_BUTTONS.map((v) => (
          <button
            key={v.name}
            onClick={() => sceneApi?.setView(v.name)}
            style={{
              padding: '3px 10px',
              fontSize: 11,
              border: 'none',
              borderRadius: 4,
              background: 'transparent',
              color: '#2d3748',
              cursor: 'pointer',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = '#e2e8f0')}
            onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
          >
            {v.label}
          </button>
        ))}
      </div>
    </div>
  )
}
