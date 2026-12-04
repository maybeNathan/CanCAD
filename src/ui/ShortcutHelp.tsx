// CanCAD — keyboard shortcuts + mouse controls help modal.
// Opened from the "?" toolbar button (registers __bfToggleHelp on mount) and
// the "?" key (handled in App).
import { useEffect, useState } from 'react'
import './panels/panels.css'

const SHORTCUTS: Array<[string, string]> = [
  ['Delete / Backspace', 'Delete selected'],
  ['Ctrl/⌘ + Z', 'Undo'],
  ['Ctrl/⌘ + Shift + Z', 'Redo'],
  ['Ctrl/⌘ + Y', 'Redo'],
  ['Ctrl/⌘ + C', 'Copy'],
  ['Ctrl/⌘ + V', 'Paste'],
  ['Ctrl/⌘ + D', 'Duplicate'],
  ['Ctrl/⌘ + G', 'Group'],
  ['Ctrl/⌘ + Shift + G', 'Ungroup'],
  ['Ctrl/⌘ + A', 'Select all'],
  ['H', 'Toggle Hole / Solid'],
  ['W', 'Workplane tool'],
  ['G', 'Gizmo: move'],
  ['E', 'Gizmo: rotate'],
  ['R', 'Show / hide rulers'],
  ['F', 'Frame selection (or home view)'],
  ['D', 'Drop to workplane'],
  ['Arrow keys', 'Nudge X/Y (Shift = 10×)'],
  ['Ctrl/⌘ + Arrow ↑/↓', 'Nudge Z (Shift = 10×)'],
  ['?', 'This help'],
  ['Esc', 'Clear selection'],
]

const MOUSE: Array<[string, string]> = [
  ['Left click', 'Select / drag object / marquee select'],
  ['Right-drag / Ctrl + drag', 'Orbit camera'],
  ['Middle / Shift + Right / Ctrl + Shift + drag', 'Pan'],
  ['Wheel', 'Zoom'],
]

export function ShortcutHelp() {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    ;(window as any).__bfToggleHelp = () => setOpen((v) => !v)
    return () => { delete (window as any).__bfToggleHelp }
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open) return null

  return (
    <div
      onClick={() => setOpen(false)}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(20,28,38,0.4)', zIndex: 9000,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: '#fff', borderRadius: 10, border: '1px solid #dde3ea',
          boxShadow: '0 12px 40px rgba(0,0,0,0.25)', width: 620, maxWidth: '90vw',
          maxHeight: '80vh', display: 'flex', flexDirection: 'column',
          fontFamily: 'system-ui, -apple-system, sans-serif', color: '#1a1a2e',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: '1px solid #eef1f5' }}>
          <span style={{ fontSize: 15, fontWeight: 600 }}>Keyboard shortcuts & mouse controls</span>
          <button
            onClick={() => setOpen(false)}
            aria-label="Close help"
            title="Close"
            style={{ border: 'none', background: 'transparent', cursor: 'pointer', fontSize: 18, color: '#6b7785', lineHeight: 1 }}
          >
            ×
          </button>
        </div>
        <div style={{ padding: '14px 18px', overflowY: 'auto' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', color: '#6b7785', marginBottom: 8 }}>Keyboard</div>
              {SHORTCUTS.map(([k, d]) => (
                <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 12, padding: '3px 0', borderBottom: '1px solid #f4f6f8' }}>
                  <span style={{ color: '#1a1a2e', whiteSpace: 'nowrap' }}>{d}</span>
                  <span style={{ color: '#6b7785', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{k}</span>
                </div>
              ))}
            </div>
            <div>
              <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', color: '#6b7785', marginBottom: 8 }}>Mouse</div>
              {MOUSE.map(([k, d]) => (
                <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 12, padding: '3px 0', borderBottom: '1px solid #f4f6f8' }}>
                  <span style={{ color: '#1a1a2e', whiteSpace: 'nowrap' }}>{d}</span>
                  <span style={{ color: '#6b7785', whiteSpace: 'nowrap' }}>{k}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
