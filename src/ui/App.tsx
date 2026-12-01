// BoolForge app shell — minimal top bar + viewport. Full side panels come later.
import React, { useEffect, useState } from 'react'
import { useStore, getState } from '../model/store'
import type { ShapeKind } from '../model/types'
import { initKernel } from '../geometry/kernel'
import { SHAPES, SHAPE_LIST } from '../geometry/shapes'
import Viewport from '../viewport/Viewport'

// Expose for automated testing (harmless in all builds).
// placeNewShape is bound to the live viewport scene here; Viewport registers
// the scene on __bf.viewportScene during mount.
;(window as any).__bf = {
  store: useStore,
  getState,
  setView: (v: string) => (window as any).__bfViewportSetView?.(v),
  SHAPES,
  placeNewShape: (kind: ShapeKind) => {
    const scene = (window as any).__bf?.viewportScene
    if (!scene) return null
    // Lazy import avoids a static cycle (Viewport → drop → evaluate → kernel).
    return import('../viewport/drop').then((m) => m.placeNewShape(kind, scene))
  },
}

function App() {
  const [kernelReady, setKernelReady] = useState(false)
  const selection = useStore((s) => s.selection)

  useEffect(() => {
    let cancelled = false
    initKernel().then(() => {
      if (!cancelled) setKernelReady(true)
    }).catch((err) => {
      console.error('Kernel failed to load', err)
      if (!cancelled) setKernelReady(true) // still render the shell
    })
    return () => { cancelled = true }
  }, [])

  const addShape = (kind: ShapeKind): void => {
    // placeNewShape raycasts the screen center onto the workplane, snaps to
    // the grid, and spirals away from existing nodes' bboxes (25 mm steps).
    void (window as any).__bf.placeNewShape(kind)
  }

  const store = useStore

  const btnStyle: React.CSSProperties = {
    padding: '4px 10px',
    fontSize: 12,
    border: '1px solid #cbd5e0',
    borderRadius: 4,
    background: '#fff',
    color: '#2d3748',
    cursor: 'pointer',
  }
  const btnDisabled: React.CSSProperties = { ...btnStyle, opacity: 0.4, cursor: 'default' }

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        width: '100vw',
        overflow: 'hidden',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      }}
    >
      {/* Top bar */}
      <div
        style={{
          height: 48,
          minHeight: 48,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 12px',
          background: '#ffffff',
          borderBottom: '1px solid #d8dee6',
          color: '#2d3748',
          overflowX: 'auto',
          overflowY: 'hidden',
        }}
      >
        <span style={{ fontWeight: 700, fontSize: 16, color: '#1e88ff', marginRight: 8 }}>
          BoolForge
        </span>

        <span style={{ width: 1, height: 24, background: '#e2e8f0', margin: '0 4px' }} />

        {/* Quick-add shape buttons */}
        {SHAPE_LIST.map((def) => (
          <button key={def.kind} onClick={() => addShape(def.kind)} style={btnStyle} title={def.label}>
            {def.label}
          </button>
        ))}

        <span style={{ width: 1, height: 24, background: '#e2e8f0', margin: '0 4px' }} />

        <button onClick={() => store.getState().undo()} disabled={!store.getState().canUndo()} style={store.getState().canUndo() ? btnStyle : btnDisabled}>
          Undo
        </button>
        <button onClick={() => store.getState().redo()} disabled={!store.getState().canRedo()} style={store.getState().canRedo() ? btnStyle : btnDisabled}>
          Redo
        </button>

        <button onClick={() => store.getState().group()} disabled={selection.length === 0} style={selection.length > 0 ? btnStyle : btnDisabled}>
          Group
        </button>
        <button onClick={() => store.getState().ungroup()} disabled={selection.length !== 1} style={selection.length === 1 ? btnStyle : btnDisabled}>
          Ungroup
        </button>
        <button
          onClick={() => {
            const s = store.getState()
            const first = s.selection[0] ? s.doc.nodes[s.selection[0]] : null
            s.setHole(!(first && first.hole))
          }}
          disabled={selection.length === 0}
          style={selection.length > 0 ? btnStyle : btnDisabled}
        >
          Hole
        </button>
        <button
          onClick={() => store.getState().deleteSelected()}
          disabled={selection.length === 0}
          style={selection.length > 0 ? { ...btnStyle, color: '#c53030', borderColor: '#feb2b2' } : btnDisabled}
        >
          Delete
        </button>
      </div>

      {/* Viewport fills the rest */}
      <div style={{ flex: 1, position: 'relative' }}>
        {kernelReady ? (
          <Viewport />
        ) : (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              height: '100%',
              color: '#718096',
              fontSize: 14,
              background: '#f4f6f8',
            }}
          >
            Loading geometry kernel…
          </div>
        )}
      </div>
    </div>
  )
}

export default App
