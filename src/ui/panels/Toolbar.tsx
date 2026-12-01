// BoolForge — Toolbar component (top bar).
import { useCallback, useEffect, useState } from 'react'
import { useStore } from '../../model/store'
import { SHAPES } from '../../geometry/shapes'
import { pickFile, downloadBlob } from '../../io/browser'
import { serializeDoc, parseDoc, importMeshAsShape } from '../../io/project'
import { exportDoc } from '../../io/exportDoc'
import { parseSTL } from '../../io/stl'
import { parseOBJ } from '../../io/obj'
import { useToastStore } from './ToastStore'
import './panels.css'

// ── SVG icons (16×16, fill: currentColor) ───────────────────────────
const ICONS = {
  new: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1a1 1 0 011 1v4h4a1 1 0 110 2H9v4a1 1 0 11-2 0V8H3a1 1 0 110-2h4V2a1 1 0 011-1z"/></svg>,
  open: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M2 3a2 2 0 012-2h4l2 2h4a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V3zm2 2v8h8V5H4z"/></svg>,
  save: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3 2a1 1 0 011 1v10a1 1 0 01-1 1h1a1 1 0 011-1V9h6v4a1 1 0 01-1 1h1a1 1 0 011-1V3a1 1 0 01-1-1H3zm2 3h6v3H5V5z"/></svg>,
  undo: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 4L1 8l3.5 4V9h4a5 5 0 01-5 5H3v-1.5h0.5a3.5 3.5 0 000-7H4V4z"/></svg>,
  redo: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M11.5 4L15 8l-3.5 4V9h-4a5 5 0 015 5h1.5V11.5h-.5a3.5 3.5 0 000-7H12V4z"/></svg>,
  copy: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M5 5a1 1 0 011-1h5a1 1 0 011 1v5a1 1 0 01-1 1H6a1 1 0 01-1-1V5zm2 2h2V6H7v1z"/></svg>,
  paste: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M6 2a1 1 0 011 1v1h2V3a1 1 0 112 0v1h2a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h2V3a1 1 0 011-1zm-2 4v8h8V6H4z"/></svg>,
  duplicate: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 4a1 1 0 011-1h5a1 1 0 011 1v5a1 1 0 01-1 1H5a1 1 0 01-1-1V4zm2 2h2V5H6v1z"/><path d="M8 8a1 1 0 011-1h1a1 1 0 011 1v1a1 1 0 01-1 1H9a1 1 0 01-1-1V8z"/></svg>,
  delete: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M5 2a1 1 0 011 1v1h4V3a1 1 0 112 0v1h2v1H4V4h2V3a1 1 0 011-1zm-1 4h8v9a1 1 0 01-1 1H5a1 1 0 01-1-1V6z"/></svg>,
  group: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/></svg>,
  ungroup: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="2" y="2" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5"/><rect x="9" y="9" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.5"/></svg>,
  hole: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>,
  mirror: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><line x1="8" y1="2" x2="8" y2="14" stroke="currentColor" strokeWidth="1"/><path d="M4 4L2 8l2 4" fill="none" stroke="currentColor" strokeWidth="1.2"/><path d="M12 4l2 4-2 4" fill="none" stroke="currentColor" strokeWidth="1.2"/></svg>,
  export: <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1l4 4h-3v4h-2V5H4l4-4z"/><path d="M2 11v3a1 1 0 001 1h10a1 1 0 001-1v-3h-2v2H4v-2H2z"/></svg>,
  caretDown: <svg width="10" height="10" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>,
}

interface ExampleEntry {
  title: string
  file: string
}

export default function Toolbar() {
  const doc = useStore((s) => s.doc)
  const selection = useStore((s) => s.selection)
  const renameDoc = useStore((s) => s.renameDoc)
  const newDoc = useStore((s) => s.newDoc)
  const loadDoc = useStore((s) => s.loadDoc)
  const undo = useStore((s) => s.undo)
  const redo = useStore((s) => s.redo)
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
  const pastLen = useStore((s) => s.past.length)
  const futureLen = useStore((s) => s.future.length)

  const addToast = useToastStore((s) => s.addToast)
  const [exportOpen, setExportOpen] = useState(false)
  const [openOpen, setOpenOpen] = useState(false)
  const [examples, setExamples] = useState<ExampleEntry[] | null>(null)

  // Load the examples index (generated separately). Hide the submenu if it
  // does not exist.
  useEffect(() => {
    let cancelled = false
    fetch('examples/index.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return
        if (Array.isArray(data) && data.length > 0) setExamples(data)
        else setExamples(null)
      })
      .catch(() => { if (!cancelled) setExamples(null) })
    return () => { cancelled = true }
  }, [])

  const selLen = selection.length

  // ── File actions ──────────────────────────────────────────────────

  const handleNew = useCallback(() => {
    newDoc()
  }, [newDoc])

  const handleOpenFile = useCallback(async () => {
    setOpenOpen(false)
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

  const handleOpenExample = useCallback(async (ex: ExampleEntry) => {
    setOpenOpen(false)
    try {
      const r = await fetch(`examples/${ex.file}`)
      if (!r.ok) throw new Error(`Failed to load example (${r.status})`)
      const parsed = parseDoc(await r.text())
      loadDoc(parsed)
    } catch (e) {
      addToast(e instanceof Error ? e.message : 'Failed to load example', 'error')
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
  const handleHole = useCallback(() => {
    const s = useStore.getState()
    const first = s.selection.length > 0 ? s.doc.nodes[s.selection[0]] : null
    s.setHole(!(first && first.hole))
  }, [])

  const handleSnapChange = useCallback((enabled: boolean) => {
    setSettings({ snapEnabled: enabled })
  }, [setSettings])

  const handleGridStepChange = useCallback((step: number) => {
    setSettings({ gridStep: step })
  }, [setSettings])

  const canGroup = selLen >= 2
  const canUngroup = selLen === 1 && doc.nodes[selection[0]]?.type === 'group'
  const canHole = selLen > 0
  const canDelete = selLen > 0
  const canDup = selLen > 0

  return (
    <div className="bf-toolbar">
      {/* Left: brand + name + file */}
      <span className="bf-brand">BoolForge</span>
      <input
        className="bf-design-name"
        value={doc.name}
        onChange={(e) => renameDoc(e.target.value)}
        title="Design name"
      />
      <div className="bf-toolbar-sep" />
      <div className="bf-toolbar-group">
        <button className="bf-btn" onClick={handleNew} title="New design" aria-label="New design">
          {ICONS.new} New
        </button>

        {/* Open: file picker + Examples submenu (if index.json exists) */}
        <div className="bf-toolbar-group" style={{ position: 'relative' }}>
          <button className="bf-btn" onClick={() => setOpenOpen(!openOpen)} title="Open file or example" aria-label="Open">
            {ICONS.open} Open {ICONS.caretDown}
          </button>
          {openOpen && (
            <div style={{
              position: 'absolute', top: '100%', left: 0, background: '#fff',
              border: '1px solid #dde3ea', borderRadius: 4, minWidth: 160,
              boxShadow: '0 4px 12px rgba(0,0,0,0.15)', zIndex: 1000, padding: '4px 0',
            }}>
              <button className="bf-btn" style={{ width: '100%', borderRadius: 0, justifyContent: 'flex-start', padding: '6px 12px', border: 'none' }} onClick={handleOpenFile}>
                Open file…
              </button>
              {examples && examples.length > 0 && (
                <>
                  <div style={{ borderTop: '1px solid #eef1f5', margin: '4px 0' }} />
                  <div style={{ padding: '2px 12px 4px', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#6b7785' }}>
                    Examples ▸
                  </div>
                  {examples.map((ex) => (
                    <button key={ex.file} className="bf-btn" style={{ width: '100%', borderRadius: 0, justifyContent: 'flex-start', padding: '6px 16px', border: 'none', background: 'transparent' }} onClick={() => handleOpenExample(ex)}>
                      {ex.title}
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
        </div>

        <button className="bf-btn" onClick={handleSave} title="Save design" aria-label="Save design">
          {ICONS.save} Save
        </button>
        <button className="bf-btn" onClick={handleImport} title="Import STL / OBJ" aria-label="Import">
          {ICONS.open} Import
        </button>
      </div>

      <div className="bf-toolbar-sep" />

      {/* Middle: edit */}
      <div className="bf-toolbar-group">
        <button className="bf-btn" disabled={pastLen === 0} onClick={undo} title="Undo (Ctrl+Z)" aria-label="Undo">
          {ICONS.undo} Undo
        </button>
        <button className="bf-btn" disabled={futureLen === 0} onClick={redo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
          {ICONS.redo} Redo
        </button>
        <button className="bf-btn" disabled={selLen === 0} onClick={handleCopy} title="Copy (Ctrl+C)" aria-label="Copy">
          {ICONS.copy} Copy
        </button>
        <button className="bf-btn" disabled={!useStore.getState().clipboard} onClick={handlePaste} title="Paste (Ctrl+V)" aria-label="Paste">
          {ICONS.paste} Paste
        </button>
        <button className="bf-btn" disabled={!canDup} onClick={handleDuplicate} title="Duplicate (Ctrl+D)" aria-label="Duplicate">
          {ICONS.duplicate} Duplicate
        </button>
        <button className="bf-btn bf-btn-danger" disabled={!canDelete} onClick={handleDelete} title="Delete (Del)" aria-label="Delete">
          {ICONS.delete} Delete
        </button>
      </div>

      <div className="bf-toolbar-sep" />

      {/* Group / Hole / Mirror */}
      <div className="bf-toolbar-group">
        <button className="bf-btn" disabled={!canGroup} onClick={handleGroup} title="Group (Ctrl+G)" aria-label="Group">
          {ICONS.group} Group
        </button>
        <button className="bf-btn" disabled={!canUngroup} onClick={handleUngroup} title="Ungroup (Ctrl+Shift+G)" aria-label="Ungroup">
          {ICONS.ungroup} Ungroup
        </button>
        <button className="bf-btn" disabled={!canHole} onClick={handleHole} title="Toggle hole (H)" aria-label="Toggle hole">
          {ICONS.hole} Hole
        </button>
        <button className="bf-btn" disabled={!canHole} onClick={handleMirrorX} title="Mirror across X" aria-label="Mirror X">
          {ICONS.mirror} X
        </button>
        <button className="bf-btn" disabled={!canHole} onClick={handleMirrorY} title="Mirror across Y" aria-label="Mirror Y">
          {ICONS.mirror} Y
        </button>
        <button className="bf-btn" disabled={!canHole} onClick={handleMirrorZ} title="Mirror across Z" aria-label="Mirror Z">
          {ICONS.mirror} Z
        </button>
      </div>

      <div className="bf-toolbar-sep" />

      {/* Export dropdown */}
      <div className="bf-toolbar-group" style={{ position: 'relative' }}>
        <button className="bf-btn" onClick={() => setExportOpen(!exportOpen)} title="Export mesh" aria-label="Export">
          {ICONS.export} Export
        </button>
        {exportOpen && (
          <div style={{
            position: 'absolute', top: '100%', left: 0, background: '#fff',
            border: '1px solid #dde3ea', borderRadius: 4, minWidth: 120,
            boxShadow: '0 4px 12px rgba(0,0,0,0.15)', zIndex: 1000, padding: '4px 0',
          }}>
            {(['stl', 'stl-ascii', 'obj', '3mf'] as const).map((fmt) => (
              <button
                key={fmt}
                className="bf-btn"
                style={{ width: '100%', borderRadius: 0, justifyContent: 'flex-start', padding: '6px 12px', border: 'none', background: 'transparent', borderBottom: fmt === '3mf' ? 'none' : '1px solid #f0f2f5' }}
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
        <label style={{ fontSize: '11px', display: 'flex', alignItems: 'center', gap: 3, cursor: 'pointer' }}>
          <input type="checkbox" checked={snapEnabled} onChange={(e) => handleSnapChange(e.target.checked)} />
          Snap
        </label>
        <select
          className="bf-input"
          style={{ height: '22px', width: 60, fontSize: '11px' }}
          value={gridStep}
          onChange={(e) => handleGridStepChange(parseFloat(e.target.value))}
          title="Grid snap step"
        >
          {[0.1, 0.25, 0.5, 1, 2, 5, 10].map((s) => (
            <option key={s} value={s}>{s}mm</option>
          ))}
        </select>
      </div>

      {/* Spacer pushes help to the right */}
      <div style={{ flex: 1 }} />

      <button
        className="bf-btn"
        onClick={() => (window as any).__bfToggleHelp?.()}
        title="Keyboard shortcuts (?)"
        aria-label="Keyboard shortcuts"
      >
        ?
      </button>
    </div>
  )
}
