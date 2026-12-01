// BoolForge — Toolbar component (top bar).
import { useCallback, useRef, useState } from 'react'
import { useStore } from '../../model/store'
import { emptyDoc } from '../../model/types'
import { SHAPES } from '../../geometry/shapes'
import { pickFile, downloadBlob } from '../../io/browser'
import { serializeDoc, parseDoc, importMeshAsShape } from '../../io/project'
import { exportDoc } from '../../io/exportDoc'
import { parseSTL } from '../../io/stl'
import { parseOBJ } from '../../io/obj'
import { useToastStore } from './ToastStore'
import './panels.css'

// SVG icons (inline for toolbar buttons)
const ICONS = {
  new: `<svg viewBox="0 0 16 16" fill="currentColor"><path d="M8 1a1 1 0 011 1v4h4a1 1 0 110 2H9v4a1 1 0 11-2 0V8H3a1 1 0 110-2h4V2a1 1 0 011-1z"/></svg>`,
  open: `<svg viewBox="0 0 16 16" fill="currentColor"><path d="M2 3a2 2 0 012-2h4l2 2h4a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V3z"/></svg>`,
  save: `<svg viewBox="0 0 16 16" fill="currentColor"><path d="M3 2a1 1 0 011 1v10a1 1 0 01-1 1h1a1 1 0 011-1V9h6v4a1 1 0 01-1 1h1a1 1 0 011-1V3a1 1 0 01-1-1H3zm2 3h6v3H5V5z"/></svg>`,
  undo: `<svg viewBox="0 0 16 16" fill="currentColor"><path d="M4.5 4L1 8l3.5 4V9h4a5 5 0 01-5 5H3v-1.5h0.5a3.5 3.5 0 000-7H4V4z"/></svg>`,
  redo: `<svg viewBox="0 0 16 16" fill="currentColor"><path d="M11.5 4L15 8l-3.5 4V9h-4a5 5 0 015 5h1.5V11.5h-.5a3.5 3.5 0 000-7H12V4z"/></svg>`,
  copy: `<svg viewBox="0 0 16 16" fill="currentColor"><path d="M5 5a1 1 0 011-1h5a1 1 0 011 1v5a1 1 0 01-1 1H6a1 1 0 01-1-1V5zm2 2h2V6H7v1z"/><path d="M3 3a1 1 0 011-1h5a1 1 0 011 1v5a1 1 0 01-1 1H4a1 1 0 01-1-1V3zm2 2h2V4H5v1z"/></svg>`,
  paste: `<svg viewBox="0 0 16 16" fill="currentColor"><path d="M6 2a1 1 0 011 1v1h2V3a1 1 0 112 0v1h2a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h2V3a1 1 0 011-1zm-2 4v8h8V6H4z"/></svg>`,
  duplicate: `<svg viewBox="0 0 16 16" fill="currentColor"><path d="M4 4a1 1 0 011-1h5a1 1 0 011 1v5a1 1 0 01-1 1H5a1 1 0 01-1-1V4zm2 2h2V5H6v1z"/><path d="M8 8a1 1 0 011-1h1a1 1 0 011 1v1a1 1 0 01-1 1H9a1 1 0 01-1-1V8z"/></svg>`,
  delete: `<svg viewBox="0 0 16 16" fill="currentColor"><path d="M5 2a1 1 0 011 1v1h4V3a1 1 0 112 0v1h2v1H4V4h2V3a1 1 0 011-1zm-1 4h8v9a1 1 0 01-1 1H5a1 1 0 01-1-1V6z"/></svg>`,
  group: `<svg viewBox="0 0 16 16" fill="currentColor"><rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/></svg>`,
  ungroup: `<svg viewBox="0 0 16 16" fill="currentColor"><rect x="2" y="2" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="9" y="9" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`,
  hole: `<svg viewBox="0 0 16 16" fill="currentColor"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>`,
  mirror: `<svg viewBox="0 0 16 16" fill="currentColor"><line x1="8" y1="2" x2="8" y2="14" stroke="currentColor" stroke-width="1"/><path d="M4 4L2 8l2 4" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M12 4l2 4-2 4" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>`,
  export: `<svg viewBox="0 0 16 16" fill="currentColor"><path d="M8 1l4 4h-3v4h-2V5H4l4-4z"/><path d="M2 11v3a1 1 0 001 1h10a1 1 0 001-1v-3h-2v2H4v-2H2z"/></svg>`,
}

export default function Toolbar() {
  const doc = useStore((s) => s.doc)
  const selection = useStore((s) => s.selection)
  const renameDoc = useStore((s) => s.renameDoc)
  const newDoc = useStore((s) => s.newDoc)
  const loadDoc = useStore((s) => s.loadDoc)
  const undo = useStore((s) => s.undo)
  const redo = useStore((s) => s.redo)
  const canUndo = useStore((s) => s.canUndo())
  const canRedo = useStore((s) => s.canRedo())
  const copy = useStore((s) => s.copy)
  const paste = useStore((s) => s.paste)
  const duplicateSelected = useStore((s) => s.duplicateSelected)
  const deleteSelected = useStore((s) => s.deleteSelected)
  const group = useStore((s) => s.group)
  const ungroup = useStore((s) => s.ungroup)
  const setHole = useStore((s) => s.setHole)
  const mirror = useStore((s) => s.mirror)
  const setSettings = useStore((s) => s.setSettings)
  const applyDoc = useStore((s) => s.applyDoc)
  const gridStep = useStore((s) => s.doc.settings.gridStep)
  const snapEnabled = useStore((s) => s.doc.settings.snapEnabled)

  const addToast = useToastStore((s) => s.addToast)
  const [exportOpen, setExportOpen] = useState(false)

  // ── File actions ──────────────────────────────────────────────────

  const handleNew = useCallback(() => {
    newDoc()
  }, [newDoc])

  const handleOpen = useCallback(async () => {
    try {
      const file = await pickFile('.json,.boolforge')
      if (!file) return
      const text = await file.text()
      const parsed = parseDoc(text)
      loadDoc(parsed)
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Failed to open file', 'error')
    }
  }, [loadDoc, addToast])

  const handleSave = useCallback(() => {
    try {
      const data = serializeDoc(doc)
      downloadBlob(data, `${doc.name || 'design'}.boolforge.json`, 'application/json')
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Failed to save', 'error')
    }
  }, [doc, addToast])

  const handleImport = useCallback(async () => {
    try {
      const file = await pickFile('.stl,.obj')
      if (!file) return
      const buf = await file.arrayBuffer()
      const name = file.name.replace(/\.[^.]+$/, '')
      let mesh: { positions: number[]; indices: number[] }
      if (file.name.endsWith('.stl')) {
        mesh = parseSTL(buf)
      } else {
        const text = new TextDecoder().decode(buf)
        mesh = parseOBJ(text)
      }
      const { doc: imported } = importMeshAsShape(doc, name, mesh)
      // Merge imported nodes into the current doc and apply with history
      const merged = {
        ...imported,
        nodes: { ...doc.nodes, ...imported.nodes },
        rootOrder: [...doc.rootOrder, ...imported.rootOrder],
        assets: { ...doc.assets, ...imported.assets },
      }
      applyDoc(merged)
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Failed to import', 'error')
    }
  }, [doc, applyDoc, addToast])

  const handleExport = useCallback(async (format: 'stl' | 'stl-ascii' | 'obj' | '3mf') => {
    try {
      const ids = selection.length > 0 ? selection : undefined
      const result = exportDoc(doc, format, ids)
      downloadBlob(result.data as BlobPart, result.filename, result.mime)
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Export failed', 'error')
    }
    setExportOpen(false)
  }, [doc, selection, addToast])

  // ── Edit actions ──────────────────────────────────────────────────

  const handleDelete = useCallback(() => { deleteSelected() }, [deleteSelected])
  const handleCopy = useCallback(() => { copy() }, [copy])
  const handlePaste = useCallback(() => { paste() }, [paste])
  const handleDuplicate = useCallback(() => { duplicateSelected() }, [duplicateSelected])
  const handleGroup = useCallback(() => { group() }, [group])
  const handleUngroup = useCallback(() => { ungroup() }, [ungroup])
  const handleMirrorX = useCallback(() => { mirror(0) }, [mirror])
  const handleMirrorY = useCallback(() => { mirror(1) }, [mirror])
  const handleMirrorZ = useCallback(() => { mirror(2) }, [mirror])

  const handleSnapChange = useCallback((enabled: boolean) => {
    setSettings({ snapEnabled: enabled })
  }, [setSettings])

  const handleGridStepChange = useCallback((step: number) => {
    setSettings({ gridStep: step })
  }, [setSettings])

  return (
    <div className="bf-toolbar">
      {/* Left: name + file */}
      <input
        className="bf-design-name"
        value={doc.name}
        onChange={(e) => renameDoc(e.target.value)}
        title="Design name"
      />
      <div className="bf-toolbar-sep" />
      <div className="bf-toolbar-group">
        <button className="bf-btn" onClick={handleNew} title="New">
          {ICONS.new} New
        </button>
        <button className="bf-btn" onClick={handleOpen} title="Open">
          {ICONS.open} Open
        </button>
        <button className="bf-btn" onClick={handleSave} title="Save">
          {ICONS.save} Save
        </button>
        <button className="bf-btn" onClick={handleImport} title="Import">
          {ICONS.open} Import
        </button>
      </div>

      <div className="bf-toolbar-sep" />

      {/* Middle: edit */}
      <div className="bf-toolbar-group">
        <button className="bf-btn" disabled={!canUndo} onClick={undo} title="Undo">
          {ICONS.undo}
        </button>
        <button className="bf-btn" disabled={!canRedo} onClick={redo} title="Redo">
          {ICONS.redo}
        </button>
        <button className="bf-btn" onClick={handleCopy} title="Copy">
          {ICONS.copy}
        </button>
        <button className="bf-btn" onClick={handlePaste} title="Paste">
          {ICONS.paste}
        </button>
        <button className="bf-btn" onClick={handleDuplicate} title="Duplicate">
          {ICONS.duplicate}
        </button>
        <button className="bf-btn bf-btn-danger" onClick={handleDelete} title="Delete">
          {ICONS.delete}
        </button>
      </div>

      <div className="bf-toolbar-sep" />

      {/* Right: transform + snap */}
      <div className="bf-toolbar-group">
        <button className="bf-btn" onClick={handleGroup} title="Group">
          {ICONS.group}
        </button>
        <button className="bf-btn" onClick={handleUngroup} title="Ungroup">
          {ICONS.ungroup}
        </button>
        <button className="bf-btn" onClick={() => setHole(true)} title="Set Hole">
          {ICONS.hole}
        </button>
        <button className="bf-btn" onClick={handleMirrorX} title="Mirror X">X</button>
        <button className="bf-btn" onClick={handleMirrorY} title="Mirror Y">Y</button>
        <button className="bf-btn" onClick={handleMirrorZ} title="Mirror Z">Z</button>
      </div>

      <div className="bf-toolbar-sep" />

      {/* Export dropdown */}
      <div className="bf-toolbar-group" style={{ position: 'relative' }}>
        <button className="bf-btn" onClick={() => setExportOpen(!exportOpen)} title="Export">
          {ICONS.export} Export
        </button>
        {exportOpen && (
          <div style={{
            position: 'absolute', top: '100%', left: 0, background: '#fff',
            border: '1px solid #dde3ea', borderRadius: 4, minWidth: 120,
            boxShadow: '0 4px 12px rgba(0,0,0,0.15)', zIndex: 1000,
          }}>
            {(['stl', 'stl-ascii', 'obj', '3mf'] as const).map((fmt) => (
              <button
                key={fmt}
                className="bf-btn"
                style={{ width: '100%', borderRadius: 0, justifyContent: 'flex-start', padding: '6px 12px', borderBottom: '1px solid #f0f2f5' }}
                onClick={() => handleExport(fmt)}
              >
                {fmt.toUpperCase()}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="bf-toolbar-sep" />

      {/* Snap control */}
      <div className="bf-toolbar-group">
        <label style={{ fontSize: '11px', display: 'flex', alignItems: 'center', gap: 3 }}>
          <input type="checkbox" checked={snapEnabled} onChange={(e) => handleSnapChange(e.target.checked)} />
          Snap
        </label>
        <select
          className="bf-input"
          style={{ height: '22px', width: 60, fontSize: '11px' }}
          value={gridStep}
          onChange={(e) => handleGridStepChange(parseFloat(e.target.value))}
        >
          {[0.1, 0.25, 0.5, 1, 2, 5, 10].map((s) => (
            <option key={s} value={s}>{s}mm</option>
          ))}
        </select>
      </div>
    </div>
  )
}
