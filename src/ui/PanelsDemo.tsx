// BoolForge — PanelsDemo page.
// Renders Toolbar, Outliner, ShapeLibrary + Inspector, and a JSON preview.
import { useEffect, useState } from 'react'
import { initKernel } from '../geometry/kernel'
import Toolbar from './panels/Toolbar'
import Outliner from './panels/Outliner'
import ShapeLibrary from './panels/ShapeLibrary'
import Inspector from './panels/Inspector'
import { ToastContainer } from './panels/Toast'
import { useAutosave } from './panels/useAutosave'
import { useStore } from '../model/store'
import './panels/panels.css'

export default function PanelsDemo() {
  const doc = useStore((s) => s.doc)
  const [ready, setReady] = useState(false)

  useAutosave()

  useEffect(() => {
    initKernel().then(() => setReady(true))
  }, [])

  if (!ready) {
    return (
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        height: '100vh', fontFamily: 'system-ui', fontSize: '14px', color: '#666',
      }}>
        Loading BoolForge kernel...
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', overflow: 'hidden', fontFamily: 'system-ui' }}>
      <Toolbar />
      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        {/* Left: Outliner */}
        <div style={{ width: 240, flexShrink: 0, borderRight: '1px solid #dde3ea' }}>
          <Outliner />
        </div>

        {/* Center: JSON preview */}
        <div style={{
          flex: 1, background: '#f4f6f8', overflow: 'auto', padding: 12,
          fontFamily: 'monospace', fontSize: '11px',
        }}>
          <pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
            {JSON.stringify(doc, null, 2)}
          </pre>
        </div>

        {/* Right: ShapeLibrary + Inspector */}
        <div style={{
          width: 300, flexShrink: 0, borderLeft: '1px solid #dde3ea',
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
        }}>
          <div style={{ flex: 1, overflow: 'auto' }}>
            <ShapeLibrary />
          </div>
          <div style={{ borderTop: '1px solid #dde3ea', maxHeight: '50%', overflow: 'auto' }}>
            <Inspector />
          </div>
        </div>
      </div>
      <ToastContainer />
    </div>
  )
}

import { createRoot } from 'react-dom/client'
const rootEl = document.getElementById('root')
if (rootEl) createRoot(rootEl).render(<PanelsDemo />)
