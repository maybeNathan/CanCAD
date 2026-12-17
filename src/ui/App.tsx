// CanCAD app shell — Toolbar / Outliner / Viewport / ShapeLibrary+Inspector.
import { setShellRunner, createWorkerShellRunner } from '../geometry/shellRouting'
import React, { useCallback, useEffect, useState } from 'react'
import { useStore, getState } from '../model/store'
import type { ShapeKind } from '../model/types'
import { initKernel, getWasm } from '../geometry/kernel'
import { SHAPES } from '../geometry/shapes'
import { setBrepApi } from '../geometry/brepRouting'
import { createBrepApi } from '../brep'
import Viewport from '../viewport/Viewport'
import Toolbar from './panels/Toolbar'
import Outliner from './panels/Outliner'
import ShapeLibrary from './panels/ShapeLibrary'
import Inspector from './panels/Inspector'
import { ToastContainer } from './panels/Toast'
import { useAutosave } from './panels/useAutosave'
import { ShortcutHelp } from './ShortcutHelp'
import { Dashboard } from './Dashboard'
import { loadDesign, setLastOpened } from '../io/autosave'
import { newDesignId, setCurrentDesignId } from '../io/designId'
import { worldBBox } from '../geometry/evaluate'

// Expose for automated testing (harmless in all builds).
// placeNewShape is bound to the live viewport scene here; Viewport registers
// the scene on __bf.viewportScene during mount.
// Real edge fillets: OpenCascade in a lazily-started worker (nothing loads until a node has fillets
// or the user opens the edge picker).
setBrepApi(createBrepApi())
// Shell (hollow) runs in its own worker; the viewport shows the solid until it lands.
setShellRunner(createWorkerShellRunner())

;(window as any).__bf = {
  store: useStore,
  getState,
  getWasm,
  // World-space bounding box of a node (for e2e assertions on placement).
  worldBBox: (id: string) => {
    const s = getState()
    return worldBBox(s.doc, id)
  },
  // Inject a fake / real B-rep implementation (tests / e2e).
  setBrepApi,
  // Bound lazily by Viewport on mount (scene not available at module load).
  setView: (v: string) => (window as any).__bfViewportSetView?.(v),
  SHAPES,
  placeNewShape: (kind: ShapeKind) => {
    const scene = (window as any).__bf?.viewportScene
    if (!scene) return null
    // Lazy import avoids a static cycle (Viewport → drop → evaluate → kernel).
    return import('../viewport/drop').then((m) => m.placeNewShape(kind, scene))
  },
  // Printability check (overhang analysis + red overlay) — Inspector + e2e.
  runPrintCheck: (id: string, thresholdDeg = 45) => {
    const scene = (window as any).__bf?.viewportScene
    if (!scene) return { ok: false as const, reason: 'viewport not ready' }
    return import('../viewport/printCheck').then((m) =>
      m.runPrintCheck(scene, getState().doc, id, thresholdDeg),
    )
  },
  clearPrintCheck: () => {
    const scene = (window as any).__bf?.viewportScene
    if (scene) import('../viewport/printCheck').then((m) => m.clearPrintCheck(scene))
  },
  // Wall thickness check (inward raycast + amber overlay) — Inspector + e2e.
  runWallCheck: (id: string, minWallMm = 1.2) => {
    const scene = (window as any).__bf?.viewportScene
    if (!scene) return { ok: false as const, reason: 'viewport not ready' }
    return import('../viewport/wallCheck').then((m) =>
      m.runWallCheck(scene, getState().doc, id, minWallMm),
    )
  },
  clearWallCheck: () => {
    const scene = (window as any).__bf?.viewportScene
    if (scene) import('../viewport/wallCheck').then((m) => m.clearWallCheck(scene))
  },
}

function App() {
  const [kernelReady, setKernelReady] = useState(false)
  const selection = useStore((s) => s.selection)
  const doc = useStore((s) => s.doc)
  const [outlinerOpen, setOutlinerOpen] = useState(true)
  const [dashboardOpen, setDashboardOpen] = useState(false)
  useAutosave()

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

  // The "?" keyboard shortcut toggles the help modal (ignored inside inputs).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '?' && e.key !== '/') return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      ;(window as any).__bfToggleHelp?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const hasSelection = selection.length > 0
  const isEmpty = doc.rootOrder.length === 0

  // ── Designs dashboard wiring ────────────────────────────────────────────
  // Expose for the Toolbar (grid button) and e2e.
  useEffect(() => {
    ;(window as any).__bf.openDashboard = () => setDashboardOpen(true)
    return () => { delete (window as any).__bf.openDashboard }
  }, [])

  const openDesign = useCallback(async (id: string) => {
    const saved = await loadDesign(id)
    if (saved) {
      getState().loadDoc(saved)
      setCurrentDesignId(id)
      await setLastOpened(id)
    }
    setDashboardOpen(false)
  }, [])

  const newDesign = useCallback(async () => {
    const id = newDesignId()
    setCurrentDesignId(id)
    getState().newDoc()
    await setLastOpened(id)
    setDashboardOpen(false)
  }, [])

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
      {/* Top: Toolbar (48 px) */}
      <div style={{ height: 48, minHeight: 48, flexShrink: 0 }}>
        <Toolbar />
      </div>

      {/* Body: Outliner | Viewport | Library+Inspector */}
      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        {/* Left: collapsible Outliner */}
        {outlinerOpen && (
          <div style={{ width: 220, minWidth: 220, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <Outliner />
          </div>
        )}
        <button
          onClick={() => setOutlinerOpen(!outlinerOpen)}
          title={outlinerOpen ? 'Hide outliner' : 'Show outliner'}
          aria-label={outlinerOpen ? 'Hide outliner' : 'Show outliner'}
          style={{
            width: 16, minHeight: 28, border: '1px solid #dde3ea', borderLeft: outlinerOpen ? 'none' : '1px solid #dde3ea',
            borderRadius: 0, background: '#fafbfc', cursor: 'pointer', display: 'flex',
            alignItems: 'center', justifyContent: 'center', padding: 0, flexShrink: 0, color: '#6b7785',
            alignSelf: 'flex-start', marginTop: 10,
          }}
        >
          <svg width="10" height="10" viewBox="0 0 12 12" fill="currentColor" style={{ transform: outlinerOpen ? 'rotate(0deg)' : 'rotate(180deg)' }}>
            <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        {/* Center: Viewport */}
        <div style={{ flex: 1, position: 'relative', minWidth: 0 }}>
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
          {/* Empty-state hint */}
          {isEmpty && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                pointerEvents: 'none',
                color: 'rgba(50,58,68,0.4)',
                fontSize: 15,
                fontWeight: 500,
                textAlign: 'center',
                padding: 20,
              }}
            >
              Drag a shape from the library or click one to add it
            </div>
          )}
        </div>

        {/* Right (300 px): ShapeLibrary + Inspector */}
        <div
          style={{
            width: 300, minWidth: 300, maxWidth: 300,
            display: 'flex', flexDirection: 'column',
            borderLeft: '1px solid #dde3ea', background: '#ffffff',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              flex: hasSelection ? 1 : 3,
              minHeight: 80,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <ShapeLibrary />
            </div>
          </div>
          {hasSelection && (
            <div
              style={{
                flex: 2,
                minHeight: 220,
                borderTop: '1px solid #dde3ea',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
              }}
            >
              <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                <Inspector />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Toasts + shortcut help */}
      <ToastContainer />
      <ShortcutHelp />
      {dashboardOpen && (
        <Dashboard onOpen={openDesign} onNew={newDesign} onClose={() => setDashboardOpen(false)} />
      )}
    </div>
  )
}

export default App
