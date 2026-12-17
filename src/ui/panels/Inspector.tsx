// CanCAD — Inspector panel (right side, below ShapeLibrary).
// Shows properties of the selected node(s).
import React, { useState, useCallback, useRef, useEffect } from 'react'
import { useStore } from '../../model/store'
import { SHAPES } from '../../geometry/shapes'
import { FILLET_PARAMS } from '../../geometry/fillet'
import { worldBBox } from '../../geometry/evaluate'
import { rotateAboutCenter } from '../../viewport/pivot'
import { getBrepApi, retryBrepMesh } from '../../geometry/brepRouting'
import { useBrepStore } from '../../geometry/brepStore'
import { useShellStore } from '../../geometry/shellStore'
import { WallCheckSection } from './WallCheckSection'
import { newId } from '../../model/ids'
import type { EdgeRef, ShapeNode, GroupNode, Doc, ParamValue, FilletFeature, FilletEdges, ShellSpec, BlendSpec } from '../../model/types'
import './panels.css'

// Collect all descendant shape ids from a group (recursive).
function collectDescendantShapeIds(doc: Doc, groupId: string): string[] {
  const ids: string[] = []
  const walk = (id: string): void => {
    const n = doc.nodes[id]
    if (!n) return
    if (n.type === 'shape') ids.push(n.id)
    else {
      for (const cid of (n as GroupNode).children) walk(cid)
    }
  }
  walk(groupId)
  return ids
}

// 16 preset colors
const PRESET_COLORS = [
  '#e8562a', '#f2a900', '#18b69e', '#2d6cdf',
  '#8b5cf6', '#e5484d', '#5ecf6e', '#3a3a3a',
  '#ff6b6b', '#ffd93d', '#6bcb77', '#4d96ff',
  '#9b59b6', '#e17055', '#00b894', '#636e72',
]

// SVG icons for align buttons
const ALIGN_MIN = <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="2" y="4" width="3" height="8" rx="0.5"/><rect x="11" y="2" width="3" height="12" rx="0.5"/></svg>
const ALIGN_CX = <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="2" y="2" width="3" height="12" rx="0.5"/><rect x="11" y="4" width="3" height="8" rx="0.5"/></svg>
const ALIGN_MAX = <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="2" y="2" width="3" height="12" rx="0.5"/><rect x="11" y="4" width="3" height="8" rx="0.5"/></svg>

// Eye and lock icons as JSX
const EYE_ON = <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 3C3.5 3 1 8 1 8s2.5 5 7 5 7-5 7-5-2.5-5-7-5zm0 8a3 3 0 110-6 3 3 0 010 6z"/></svg>
const EYE_OFF = <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5zm7-3a3 3 0 100 6 3 3 0 000-6z"/></svg>
const LOCK_ON = <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M12 6V4a4 4 0 00-8 0v2H3v9h10V6h-1zm-6-2a2 2 0 114 0v2H6V4zm1 6a1 1 0 102 0 1 1 0 00-2 0zm4 0a1 1 0 102 0 1 1 0 00-2 0z"/></svg>
const LOCK_OFF = <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M12 6V4a4 4 0 00-8 0v2H3v9h10V6h-1zm-6-2a2 2 0 114 0v2H6V4zm2 6a1 1 0 102 0 1 1 0 00-2 0z"/></svg>

export default function Inspector() {
  const doc = useStore((s) => s.doc)
  const selection = useStore((s) => s.selection)
  const updateNode = useStore((s) => s.updateNode)
  const updateNodes = useStore((s) => s.updateNodes)
  const setHole = useStore((s) => s.setHole)
  const mirror = useStore((s) => s.mirror)
  const align = useStore((s) => s.align)
  const dropToWorkplane = useStore((s) => s.dropToWorkplane)
  const gridStep = useStore((s) => s.doc.settings.gridStep)

  const [solidMode, setSolidMode] = useState<'solid' | 'hole'>('solid')
  const [showPalette, setShowPalette] = useState(false)

  // Recompute solid/hole state when selection changes
  useEffect(() => {
    if (selection.length === 0) return
    const allHole = selection.every((id) => doc.nodes[id]?.hole)
    setSolidMode(allHole ? 'hole' : 'solid')
  }, [selection, doc])

  if (selection.length === 0) return null

  // Single shape selection
  if (selection.length === 1) {
    const id = selection[0]
    const node = doc.nodes[id]
    if (!node) return null

    if (node.type === 'group') {
      return (
        <>
          <GroupInspector node={node as GroupNode} gridStep={gridStep} />
          <PatternSection ids={[id]} />
        </>
      )
    }

    return (
      <>
        <ShapeInspector
          node={node as ShapeNode}
          gridStep={gridStep}
          solidMode={solidMode}
          onSolidModeChange={setSolidMode}
          showPalette={showPalette}
          onShowPaletteChange={setShowPalette}
        />
        <PatternSection ids={[id]} />
      </>
    )
  }

  // Multi-selection
  return <MultiInspector
    ids={selection}
    doc={doc}
    solidMode={solidMode}
    onSolidModeChange={setSolidMode}
    gridStep={gridStep}
    showPalette={showPalette}
    onShowPaletteChange={setShowPalette}
  />
}

// ── Single Shape Inspector ─────────────────────────────────────────

function ShapeInspector({
  node, gridStep, solidMode, onSolidModeChange, showPalette, onShowPaletteChange,
}: {
  node: ShapeNode
  gridStep: number
  solidMode: 'solid' | 'hole'
  onSolidModeChange: (m: 'solid' | 'hole') => void
  showPalette: boolean
  onShowPaletteChange: (v: boolean) => void
}) {
  const updateNode = useStore((s) => s.updateNode)
  const setHole = useStore((s) => s.setHole)
  const def = SHAPES[node.kind]
  const params = def ? def.params : []

  // Edge params: filletTop, filletBottom, edgeStyle (from FILLET_PARAMS)
  // plus cornerRadius (box-specific).
  const EDGE_KEYS = new Set(['filletTop', 'filletBottom', 'edgeStyle', 'cornerRadius'])
  const edgeParams = params.filter((p) => EDGE_KEYS.has(p.key))
  const regularParams = params.filter((p) => !EDGE_KEYS.has(p.key))

  const handleParamChange = useCallback((key: string, value: ParamValue) => {
    const existing = node.params || {}
    updateNode(node.id, { params: { ...existing, [key]: value } } as any)
  }, [node, updateNode])

  const handleSizeChange = useCallback((axis: 0 | 1 | 2, value: number) => {
    const newSize = [...node.size] as [number, number, number]
    newSize[axis] = value
    updateNode(node.id, { size: newSize } as any)
  }, [node, updateNode])

  const handlePosChange = useCallback((axis: 0 | 1 | 2, value: number) => {
    const newPos = [...node.transform.position] as [number, number, number]
    newPos[axis] = value
    updateNode(node.id, { transform: { position: newPos, rotation: node.transform.rotation } })
  }, [node, updateNode])

  const handleRotChange = useCallback((axis: 0 | 1 | 2, value: number) => {
    const newRot = [...node.transform.rotation] as [number, number, number]
    newRot[axis] = value
    // Rotate about the bbox center: keep the world-space center fixed while the
    // rotation changes (matches the arc handles; no-op for Z).
    const t = rotateAboutCenter(node.transform, node.size, newRot)
    updateNode(node.id, { transform: t })
  }, [node, updateNode])

  const handleNameChange = useCallback((name: string) => {
    updateNode(node.id, { name })
  }, [node.id, updateNode])

  const handleToggleHole = useCallback(() => {
    const newMode = solidMode === 'solid' ? 'hole' : 'solid'
    onSolidModeChange(newMode)
    setHole(newMode === 'hole')
  }, [solidMode, setHole, onSolidModeChange])

  const handleColorChange = useCallback((color: string) => {
    updateNode(node.id, { color })
    onShowPaletteChange(false)
  }, [node.id, updateNode, onShowPaletteChange])

  return (
    <div className="bf-panel" style={{ border: 'none', borderRadius: 0, height: '100%', overflowY: 'auto', overflowX: 'hidden' }}>
      {/* Header */}
      <div className="bf-inspector-header">
        <input
          className="bf-inspector-name"
          value={node.name}
          onChange={(e) => handleNameChange(e.target.value)}
          onBlur={(e) => handleNameChange(e.target.value.trim() || node.name)}
        />
        <button
          className="bf-btn-icon"
          onClick={() => updateNode(node.id, { locked: !node.locked })}
          title={node.locked ? 'Unlock' : 'Lock'}
        >
          {node.locked ? LOCK_ON : LOCK_OFF}
        </button>
        <button
          className="bf-btn-icon"
          onClick={() => updateNode(node.id, { hidden: !node.hidden })}
          title={node.hidden ? 'Show' : 'Hide'}
        >
          {node.hidden ? EYE_OFF : EYE_ON}
        </button>
      </div>

      {/* Solid / Hole toggle */}
      <div className="bf-solid-hole">
        <button className={solidMode === 'solid' ? 'active' : ''} onClick={() => {
          if (solidMode !== 'solid') { onSolidModeChange('solid'); setHole(false) }
        }}>
          <span style={{ width: 10, height: 10, borderRadius: '50%', background: node.color }} />
          Solid
        </button>
        <button className={solidMode === 'hole' ? 'active' : ''} onClick={handleToggleHole}>
          Hole
        </button>
      </div>

      {/* Color */}
      <div className="bf-color-row">
        <button
          className="bf-color-swatch"
          style={{ background: node.color }}
          onClick={() => onShowPaletteChange(!showPalette)}
        >
          <input
            type="color"
            value={node.color}
            onChange={(e) => handleColorChange(e.target.value)}
          />
        </button>
        <span style={{ fontSize: '11px', color: '#888' }}>{node.color}</span>
        {showPalette && (
          <div className="bf-color-palette" style={{ position: 'absolute', background: '#fff', border: '1px solid #dde3ea', borderRadius: 6, padding: 6, zIndex: 100, boxShadow: '0 4px 12px rgba(0,0,0,0.15)' }}>
            {PRESET_COLORS.map((c) => (
              <button key={c} style={{ background: c }} onClick={() => handleColorChange(c)} />
            ))}
          </div>
        )}
      </div>

      {/* Size */}
      <div className="bf-section">
        <div className="bf-section-header">Size (mm)</div>
        <NumberField label="W" value={node.size[0]} step={gridStep} onChange={(v) => handleSizeChange(0, v)} />
        <NumberField label="D" value={node.size[1]} step={gridStep} onChange={(v) => handleSizeChange(1, v)} />
        <NumberField label="H" value={node.size[2]} step={gridStep} onChange={(v) => handleSizeChange(2, v)} />
        {node.kind === 'sketch' && node.sketch && (
          <NumberField
            label="Extrude"
            value={node.sketch.height}
            step={gridStep}
            unit="mm"
            onChange={(v) => updateNode(node.id, { sketch: { ...node.sketch, height: Math.max(0.1, v) } })}
          />
        )}
      </div>

      {/* Position */}
      <div className="bf-section">
        <div className="bf-section-header">Position (mm)</div>
        <NumberField label="X" value={node.transform.position[0]} step={gridStep} onChange={(v) => handlePosChange(0, v)} />
        <NumberField label="Y" value={node.transform.position[1]} step={gridStep} onChange={(v) => handlePosChange(1, v)} />
        <NumberField label="Z" value={node.transform.position[2]} step={gridStep} onChange={(v) => handlePosChange(2, v)} />
      </div>

      {/* Rotation */}
      <div className="bf-section">
        <div className="bf-section-header">Rotation (deg)</div>
        <NumberField label="X" value={node.transform.rotation[0]} step={gridStep} unit="°" onChange={(v) => handleRotChange(0, v)} />
        <NumberField label="Y" value={node.transform.rotation[1]} step={gridStep} unit="°" onChange={(v) => handleRotChange(1, v)} />
        <NumberField label="Z" value={node.transform.rotation[2]} step={gridStep} unit="°" onChange={(v) => handleRotChange(2, v)} />
      </div>

      {/* Edge params (fillets, corner radius) */}
      {edgeParams.length > 0 && (
        <div className="bf-section">
          <div className="bf-section-header">Edges</div>
          {edgeParams.map((p) => (
            <ParamField
              key={p.key}
              spec={p}
              value={node.params[p.key] ?? p.default}
              onChange={(v) => handleParamChange(p.key, v)}
            />
          ))}
        </div>
      )}

      {/* B-rep edge fillets */}
      <FilletsSection node={node} />
      <PrintCheckSection node={node} />
      <WallCheckSection node={node} />

      {/* Shell / hollow */}
      <ShellSection node={node} ids={[node.id]} />

      {/* Other shape-specific params */}
      {regularParams.length > 0 && (
        <div className="bf-section">
          <div className="bf-section-header">Parameters</div>
          {regularParams.map((p) => (
            <ParamField
              key={p.key}
              spec={p}
              value={node.params[p.key] ?? p.default}
              onChange={(v) => handleParamChange(p.key, v)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

// ── B-rep Fillets section ──────────────────────────────────────────
// Shows for every single selected node. If the B-rep API is missing or the
// node's subtree is not representable, a grey reason is shown. "+ Fillet
// edges" starts the viewport edge-pick tool; a floating panel collects the
// selection + radius/style and applies a FilletFeature via updateNode (one
// undo step). Existing fillets are listed with edit-radius + delete.

function filletsLabel(f: FilletFeature): string {
  const edges =
    f.edges.kind === 'refs' ? `${f.edges.refs.length} edges` : `${f.edges.kind} edges`
  return `${f.style === 'chamfer' ? 'Chamfer' : 'Round'} ${f.radius} mm · ${edges}`
}

function FilletsSection({ node }: { node: ShapeNode | GroupNode }) {
  const updateNode = useStore((s) => s.updateNode)
  const pending = useBrepStore((s) => s.pending)
  const errors = useBrepStore((s) => s.errors)

  const [draft, setDraft] = useState<{
    edges: FilletEdges
    radius: number
    style: 'round' | 'chamfer'
    /** Id of the existing fillet being edited (Apply replaces it in place). */
    editingId?: string
  } | null>(null)

  // The pick result (refs or quick-select kind) arrives after the viewport
  // edge-pick tool closes; we render the floating panel when it is set.
  const handlePickDone = useCallback(
    (edges: FilletEdges): void => setDraft({ edges, radius: 1, style: 'round' }),
    [],
  )
  const handlePickCancel = useCallback((): void => setDraft(null), [])
  // Live picked-edge updates while the picker is open (keeps radius/style the user already set).
  const handlePickChange = useCallback(
    (refs: EdgeRef[]): void => setDraft((d) => (d ? { ...d, edges: { kind: 'refs', refs } } : d)),
    [],
  )

  // Subscribe to the one-shot pick result exposed by the viewport tool.
  useEffect(() => {
    ;(window as any).__bf.onEdgePickDone = handlePickDone
    ;(window as any).__bf.onEdgePickCancel = handlePickCancel
    ;(window as any).__bf.onEdgePickChange = handlePickChange
    return () => {
      delete (window as any).__bf.onEdgePickChange
      delete (window as any).__bf.onEdgePickDone
      delete (window as any).__bf.onEdgePickCancel
    }
  }, [handlePickDone, handlePickCancel, handlePickChange])

  const doc = useStore.getState().doc
  const api = getBrepApi()
  const support = api ? api.supported(doc, node.id) : null
  const unsupported = !api || (support !== null && support.ok === false)

  const startPick = useCallback(async () => {
    // Close any picker still open from a previous apply (applyDraft keeps it
    // open for the edit flow); start fresh.
    ;(window as any).__bf?.stopEdgePick?.()
    // Show the panel right away: pick edges in the viewport OR use a quick-select button.
    setDraft({ edges: { kind: 'refs', refs: [] }, radius: 1, style: 'round' })
    const started = await (window as any).__bf?.startEdgePick?.(node.id)
    if (!started) {
      // Tool failed to start (no edges / unsupported): cancel the draft.
      ;(window as any).__bf?.onEdgePickCancel?.()
    }
  }, [node.id])

  // Edit an existing fillet's edges: reopen the picker pre-selected with that
  // fillet's edges (refs matched by nearest world mid; quick kinds by position).
  const startEdit = useCallback(async (f: FilletFeature): Promise<void> => {
    setDraft({ edges: f.edges, radius: f.radius, style: f.style, editingId: f.id })
    const started = await (window as any).__bf?.startEdgePick?.(node.id)
    if (!started) {
      ;(window as any).__bf?.onEdgePickCancel?.()
      return
    }
    // For ref-based fillets: match the stored refs to the picker's edges by
    // nearest world midpoint, then pre-select those edges.
    if (f.edges.kind === 'refs' && f.edges.refs.length > 0) {
      const info = (window as any).__bf?.debugEdgePick?.()
      if (!info || !info.edges || info.edges.length === 0) return
      const doc = useStore.getState().doc
      const n = doc.nodes[node.id]
      const isShape = n && n.type === 'shape'
      const sz = isShape ? (n as ShapeNode).size : [1, 1, 1]
      const pre: number[] = []
      for (const r of f.edges.refs) {
        // Denormalize the stored ref mid (shape refs are normalized by size).
        const denorm: [number, number, number] = isShape
          ? [r.mid[0] * sz[0], r.mid[1] * sz[1], r.mid[2] * sz[2]]
          : [r.mid[0], r.mid[1], r.mid[2]]
        let best = -1
        let bestD = Infinity
        for (const e of info.edges) {
          const dd =
            Math.abs(e.worldMid[0] - denorm[0]) +
            Math.abs(e.worldMid[1] - denorm[1]) +
            Math.abs(e.worldMid[2] - denorm[2])
          if (dd < bestD) { bestD = dd; best = e.index }
        }
        if (best >= 0 && !pre.includes(best)) pre.push(best)
      }
      ;(window as any).__bf?.debugEdgePick?.(pre)
    }
    // Quick kinds (all/top/bottom/vertical) keep their draft edges unchanged.
  }, [node.id])

  const applyDraft = useCallback(() => {
    if (!draft) return
    if (draft.edges.kind === 'refs' && draft.edges.refs.length === 0) return // nothing picked yet
    const feature: FilletFeature = {
      // Keep the same id when editing an existing fillet (replaces it in place).
      id: draft.editingId ?? newId('f'),
      edges: draft.edges,
      radius: draft.radius,
      style: draft.style,
    }
    const existing = node.fillets ?? []
    const next = draft.editingId
      ? existing.map((f) => (f.id === draft.editingId ? feature : f))
      : [...existing, feature]
    // Close the picker together with the panel (leaving the edge overlay open with no panel was confusing).
    ;(window as any).__bf?.stopEdgePick?.()
    updateNode(node.id, { fillets: next })
    setDraft(null)
  }, [draft, node, updateNode])

  const changeRadius = useCallback(
    (fid: string, radius: number): void => {
      const next = (node.fillets ?? []).map((f) => (f.id === fid ? { ...f, radius } : f))
      updateNode(node.id, { fillets: next })
    },
    [node, updateNode],
  )

  const removeFillet = useCallback(
    (fid: string): void => {
      const next = (node.fillets ?? []).filter((f) => f.id !== fid)
      updateNode(node.id, { fillets: next.length > 0 ? next : undefined })
    },
    [node, updateNode],
  )

  const error = errors[node.id]

  return (
    <div className="bf-section" data-bf="fillets">
      <div className="bf-section-header">FILLETS</div>

      {unsupported && (
        <div style={{ fontSize: 11, color: '#a0aec0', padding: '2px 0' }}>
          {!api ? 'B-rep fillets unavailable (API not loaded)' : (support as { reason: string }).reason}
        </div>
      )}

      {!unsupported && (
        <button
          className="bf-btn"
          style={{ width: '100%', marginBottom: 6 }}
          onClick={startPick}
        >
          + Fillet edges
        </button>
      )}

      {pending > 0 && (
        <div className="bf-fillet-progress" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 0', fontSize: 11, color: '#4a5568' }}>
          <span className="bf-spinner" aria-hidden="true" />
          <span>Computing fillets…</span>
        </div>
      )}

      {/* Existing fillets */}
      {(node.fillets ?? []).map((f) => (
        <div
          key={f.id}
          style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 4, fontSize: 11 }}
        >
          <span style={{ flex: 1, color: '#2d3748' }}>{filletsLabel(f)}</span>
          <input
            type="number"
            value={f.radius}
            min={0.1}
            step={0.5}
            style={{ width: 48, fontSize: 11, padding: '2px 4px', border: '1px solid #dde3ea', borderRadius: 3 }}
            onChange={(e) => {
              const v = parseFloat(e.target.value)
              if (isFinite(v) && v > 0) changeRadius(f.id, v)
            }}
          />
          <button
            className="bf-btn-icon"
            onClick={() => startEdit(f)}
            title="Edit edges"
            style={{ fontSize: 14, lineHeight: '14px' }}
          >
            ✎
          </button>
          <button
            className="bf-btn-icon"
            onClick={() => removeFillet(f.id)}
            title="Remove fillet"
            style={{ fontSize: 14, lineHeight: '14px' }}
          >
            ×
          </button>
        </div>
      ))}

      {/* Error + Retry shown under the fillet list (node-level error state) */}
      {error && (node.fillets ?? []).length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#e5484d', padding: '0 0 4px 2px' }}>
          <span style={{ flex: 1 }}>{error}</span>
          <button
            className="bf-btn"
            style={{ fontSize: 10, padding: '1px 8px' }}
            onClick={() => retryBrepMesh(useStore.getState().doc, node.id)}
          >
            Retry
          </button>
        </div>
      )}

      {/* Fillet draft panel, in the Inspector flow right under the FILLETS section. */}
      {draft && (
        <div
          className="bf-fillet-draft"
          style={{
            margin: '6px 10px 10px', background: '#f5f9ff', border: '1px solid #1e88ff', borderRadius: 6,
            padding: 8,
          }}
        >
          <div style={{ fontSize: 11, color: '#5b6b7c', marginBottom: 4 }}>
            {draft.editingId ? 'Editing fillet edges — click to toggle, then Apply replaces it:' : 'Click edges in the viewport, or use a quick-select:'}
          </div>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
            {draft.edges.kind === 'refs' ? `${draft.edges.refs.length} edge(s) selected` : `Quick-select: ${draft.edges.kind}`}
          </div>
          <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
            {(['all', 'top', 'bottom', 'vertical'] as const).map((k) => (
              <button
                key={k}
                className="bf-btn"
                style={{ flex: 1, fontSize: 10 }}
                onClick={() => setDraft((d) => (d ? { ...d, edges: { kind: k } } : d))}
              >
                {k[0].toUpperCase() + k.slice(1)}
              </button>
            ))}
          </div>
          <NumberField
            label="Radius"
            value={draft.radius}
            step={0.5}
            unit="mm"
            onChange={(v) => setDraft((d) => (d ? { ...d, radius: v } : d))}
          />
          <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
            <button
              className="bf-btn"
              style={{ flex: 1 }}
              onClick={() => setDraft((d) => (d ? { ...d, style: 'round' } : d))}
            >
              Round
            </button>
            <button
              className="bf-btn"
              style={{ flex: 1 }}
              onClick={() => setDraft((d) => (d ? { ...d, style: 'chamfer' } : d))}
            >
              Chamfer
            </button>
          </div>
          <div style={{ display: 'flex', gap: 4, marginTop: 8 }}>
            <button className="bf-btn" style={{ flex: 1, background: '#1e88ff', color: '#fff', border: 'none' }} onClick={applyDraft}>
              {draft.editingId ? 'Apply changes' : 'Apply'}
            </button>
            <button className="bf-btn" style={{ flex: 1 }} onClick={() => { ;(window as any).__bf?.stopEdgePick?.(); handlePickCancel() }}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Shell (hollow) section ─────────────────────────────────────────
// Applies node.shell (ShellSpec) via the store's setShell action (one undo
// step). Works for a single node or a multi-selection. Disabled with a
// tooltip when the node is a hole.

const OPEN_OPTIONS: Array<{ key: ShellSpec['open']; label: string }> = [
  { key: 'none', label: 'None' },
  { key: 'top', label: 'Top' },
  { key: 'bottom', label: 'Bottom' },
]

function ShellSection({ node, ids }: { node: { id: string; hole?: boolean }; ids: string[] }) {
  const setShell = useStore((s) => s.setShell)
  const shell = (node as { shell?: ShellSpec }).shell
  const hollow = !!shell
  const isHole = !!node.hole
  const thickness = shell?.thickness ?? 2
  const open = shell?.open ?? 'none'
  const shellPending = useShellStore((s) => s.pending)
  const shellError = useShellStore((s) => s.errors[node.id])

  const apply = useCallback((patch: Partial<ShellSpec> | null) => {
    if (patch === null) {
      setShell(ids, undefined)
      return
    }
    const next: ShellSpec = { thickness: 2, open: 'none', ...patch }
    setShell(ids, next)
  }, [ids, setShell])

  if (isHole) {
    return (
      <div className="bf-section" data-bf="shell" title="Shell isn't available for holes">
        <div className="bf-section-header">SHELL</div>
        <div style={{ fontSize: 11, color: '#a0aec0', padding: '2px 0' }}>
          Shell isn't available for holes
        </div>
      </div>
    )
  }

  return (
    <div className="bf-section" data-bf="shell">
      <div className="bf-section-header">SHELL</div>

      {/* Hollow toggle (+ "Computing…" while this node's shell job is pending) */}
      <div className="bf-field">
        <span className="bf-field-label">Hollow</span>
        <input
          type="checkbox"
          data-bf="shell-hollow"
          checked={hollow}
          onChange={(e) => {
            if (e.target.checked) apply({ thickness: 2, open: 'none' })
            else apply(null)
          }}
        />
        {shellPending > 0 && hollow && (
          <span className="bf-fillet-progress" data-bf="shell-computing" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginLeft: 'auto', fontSize: 11, color: '#4a5568' }}>
            <span className="bf-spinner" style={{ width: 10, height: 10 }} aria-hidden="true" />
            Computing…
          </span>
        )}
      </div>

      {hollow && (
        <>
          {/* Wall thickness */}
          <div className="bf-field">
            <span className="bf-field-label">Wall</span>
            <input
              className="bf-input bf-input-sm"
              type="number"
              data-bf="shell-thickness"
              min={0.4}
              step={0.1}
              value={thickness}
              onChange={(e) => {
                const v = parseFloat(e.target.value)
                if (isFinite(v) && v >= 0.4) apply({ thickness: v, open })
              }}
            />
            <span className="bf-input-unit">mm</span>
          </div>

          {/* Open: None / Top / Bottom segmented */}
          <div className="bf-field">
            <span className="bf-field-label">Open</span>
            <div style={{ display: 'flex', gap: 4 }}>
              {OPEN_OPTIONS.map((o) => (
                <button
                  key={o.key}
                  className="bf-btn"
                  data-bf={`shell-open-${o.key}`}
                  style={{
                    flex: 1,
                    fontSize: 10,
                    opacity: open === o.key ? 1 : 0.55,
                    background: open === o.key ? '#1e88ff' : undefined,
                    color: open === o.key ? '#fff' : undefined,
                  }}
                  onClick={() => apply({ thickness, open: o.key })}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Shell computation error for this node (from the shell worker) */}
      {shellError && (
        <div data-bf="shell-error" style={{ fontSize: 11, color: '#e5484d', padding: '2px 0 4px' }}>
          {shellError}
        </div>
      )}
    </div>
  )
}

// ── Organic join (groups) ──────────────────────────────────────────
// Toggles node.blend via the store's setBlend (one undo step). The fillet is computed in the shell
// worker (geometry/blend.ts); until it lands the group shows its hard seam.

const BLEND_DEFAULT = 3
const BLEND_MIN = 0.5
const BLEND_MAX = 20

function OrganicJoinSection({ node }: { node: GroupNode }) {
  const setBlend = useStore((s) => s.setBlend)
  const doc = useStore((s) => s.doc)
  const pending = useShellStore((s) => s.pending)
  const error = useShellStore((s) => s.errors[node.id])
  const blend: BlendSpec | undefined = node.blend
  const on = !!blend
  const radius = blend?.radius ?? BLEND_DEFAULT
  const solids = node.children.filter((c) => doc.nodes[c] && !doc.nodes[c].hole && !doc.nodes[c].hidden).length
  const hasFillets = !!node.fillets?.length
  const apply = (r: number | null) => setBlend([node.id], r === null ? undefined : { radius: Math.min(BLEND_MAX, Math.max(BLEND_MIN, r)) })
  // The slider shows a draft while dragging and commits on release: one worker job + one undo step.
  const [draft, setDraft] = useState<number | null>(null)
  const commitDraft = () => {
    if (draft !== null && draft !== radius) apply(draft)
    setDraft(null)
  }

  return (
    <div className="bf-section" data-bf="organic-join">
      <div className="bf-section-header">ORGANIC JOIN</div>
      <div className="bf-field" title="Fuse the parts with a smooth, rounded joint instead of a sharp seam">
        <span className="bf-field-label">Smooth</span>
        <input
          type="checkbox"
          data-bf="organic-join-toggle"
          checked={on}
          disabled={hasFillets && !on}
          onChange={(e) => apply(e.target.checked ? radius : null)}
        />
        {on && pending > 0 && (
          <span className="bf-fillet-progress" data-bf="organic-join-computing" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginLeft: 'auto', fontSize: 11, color: '#4a5568' }}>
            <span className="bf-spinner" style={{ width: 10, height: 10 }} aria-hidden="true" />
            Computing…
          </span>
        )}
      </div>
      {on && (
        <div className="bf-field">
          <span className="bf-field-label">Radius</span>
          <input
            type="range"
            data-bf="organic-join-slider"
            min={BLEND_MIN}
            max={BLEND_MAX}
            step={0.5}
            value={draft ?? radius}
            style={{ flex: 1, minWidth: 60 }}
            onChange={(e) => setDraft(parseFloat(e.target.value))}
            onPointerUp={commitDraft}
            onKeyUp={commitDraft}
            onBlur={commitDraft}
          />
          <input
            className="bf-input bf-input-sm"
            type="number"
            data-bf="organic-join-radius"
            min={BLEND_MIN}
            max={BLEND_MAX}
            step={0.5}
            value={draft ?? radius}
            onChange={(e) => {
              const v = parseFloat(e.target.value)
              if (isFinite(v) && v >= BLEND_MIN) apply(v)
            }}
          />
          <span className="bf-input-unit">mm</span>
        </div>
      )}
      {hasFillets && !on && (
        <div style={{ fontSize: 11, color: '#a0aec0', padding: '2px 0' }}>Remove the edge fillets to use an organic join</div>
      )}
      {on && solids < 2 && (
        <div style={{ fontSize: 11, color: '#a0aec0', padding: '2px 0' }}>Needs at least two solid parts in the group</div>
      )}
      {on && error && (
        <div data-bf="organic-join-error" style={{ fontSize: 11, color: '#e5484d', padding: '2px 0 4px' }}>{error}</div>
      )}
    </div>
  )
}

// ── Group Inspector ────────────────────────────────────────────────

function GroupInspector({ node, gridStep }: { node: GroupNode; gridStep: number }) {
  const doc = useStore((s) => s.doc)
  const updateNode = useStore((s) => s.updateNode)
  const updateNodes = useStore((s) => s.updateNodes)
  const setHole = useStore((s) => s.setHole)
  const ungroup = useStore((s) => s.ungroup)

  const [solidMode, setSolidMode] = useState<'solid' | 'hole'>(node.hole ? 'hole' : 'solid')
  const [showPalette, setShowPalette] = useState(false)

  useEffect(() => {
    setSolidMode(node.hole ? 'hole' : 'solid')
  }, [node.hole])

  const handlePosChange = (axis: 0 | 1 | 2, value: number) => {
    const newPos = [...node.transform.position] as [number, number, number]
    newPos[axis] = value
    updateNode(node.id, { transform: { position: newPos, rotation: node.transform.rotation } })
  }

  const handleRotChange = (axis: 0 | 1 | 2, value: number) => {
    const newRot = [...node.transform.rotation] as [number, number, number]
    newRot[axis] = value
    updateNode(node.id, { transform: { position: node.transform.position, rotation: newRot } })
  }

  const handleToggleHole = useCallback(() => {
    const newMode = solidMode === 'solid' ? 'hole' : 'solid'
    setSolidMode(newMode)
    setHole(newMode === 'hole')
  }, [solidMode, setHole])

  // Propagate color to all descendant shapes in one undo step.
  const handleColorChange = useCallback((color: string) => {
    const shapeIds = collectDescendantShapeIds(doc, node.id)
    const patches: Record<string, { color: string }> = {}
    for (const id of shapeIds) patches[id] = { color }
    updateNodes(patches)
    setShowPalette(false)
  }, [doc, node.id, updateNodes])

  // World bbox for the group.
  const worldBb = worldBBox(doc, node.id)
  const bboxW = worldBb.max[0] - worldBb.min[0]
  const bboxD = worldBb.max[1] - worldBb.min[1]
  const bboxH = worldBb.max[2] - worldBb.min[2]

  return (
    <div className="bf-panel" style={{ border: 'none', borderRadius: 0, height: '100%' }}>
      <div className="bf-inspector-header">
        <input
          className="bf-inspector-name"
          value={node.name}
          onChange={(e) => updateNode(node.id, { name: e.target.value })}
          onBlur={(e) => updateNode(node.id, { name: e.target.value.trim() || node.name })}
        />
        <button className="bf-btn-icon" onClick={() => updateNode(node.id, { locked: !node.locked })} title={node.locked ? 'Unlock' : 'Lock'}>
          {node.locked ? LOCK_ON : LOCK_OFF}
        </button>
        <button className="bf-btn-icon" onClick={() => updateNode(node.id, { hidden: !node.hidden })} title={node.hidden ? 'Show' : 'Hide'}>
          {node.hidden ? EYE_OFF : EYE_ON}
        </button>
      </div>

      {/* Solid / Hole toggle */}
      <div className="bf-solid-hole">
        <button className={solidMode === 'solid' ? 'active' : ''} onClick={() => {
          if (solidMode !== 'solid') { setSolidMode('solid'); setHole(false) }
        }}>
          <span style={{ width: 10, height: 10, borderRadius: '50%', background: node.color }} />
          Solid
        </button>
        <button className={solidMode === 'hole' ? 'active' : ''} onClick={handleToggleHole}>
          Hole
        </button>
      </div>

      {/* Color */}
      <div className="bf-color-row">
        <button
          className="bf-color-swatch"
          style={{ background: node.color }}
          onClick={() => setShowPalette(!showPalette)}
        >
          <input
            type="color"
            value={node.color}
            onChange={(e) => handleColorChange(e.target.value)}
          />
        </button>
        <span style={{ fontSize: '11px', color: '#888' }}>{node.color}</span>
        {showPalette && (
          <div className="bf-color-palette" style={{ position: 'absolute', background: '#fff', border: '1px solid #dde3ea', borderRadius: 6, padding: 6, zIndex: 100, boxShadow: '0 4px 12px rgba(0,0,0,0.15)' }}>
            {PRESET_COLORS.map((c) => (
              <button key={c} style={{ background: c }} onClick={() => handleColorChange(c)} />
            ))}
          </div>
        )}
      </div>

      {/* World bbox */}
      <div className="bf-section">
        <div className="bf-section-header">Size (mm)</div>
        <div className="bf-field">
          <span className="bf-field-label">W</span>
          <input className="bf-input bf-input-sm" type="text" value={bboxW.toFixed(1)} readOnly style={{ color: '#888', cursor: 'default' }} />
          <span className="bf-input-unit">mm</span>
        </div>
        <div className="bf-field">
          <span className="bf-field-label">D</span>
          <input className="bf-input bf-input-sm" type="text" value={bboxD.toFixed(1)} readOnly style={{ color: '#888', cursor: 'default' }} />
          <span className="bf-input-unit">mm</span>
        </div>
        <div className="bf-field">
          <span className="bf-field-label">H</span>
          <input className="bf-input bf-input-sm" type="text" value={bboxH.toFixed(1)} readOnly style={{ color: '#888', cursor: 'default' }} />
          <span className="bf-input-unit">mm</span>
        </div>
        <div style={{ fontSize: '10px', color: '#aaa', marginTop: 2 }}>drag handles to resize</div>
      </div>

      <div className="bf-section">
        <div className="bf-section-header">Position (mm)</div>
        <NumberField label="X" value={node.transform.position[0]} step={gridStep} onChange={(v) => handlePosChange(0, v)} />
        <NumberField label="Y" value={node.transform.position[1]} step={gridStep} onChange={(v) => handlePosChange(1, v)} />
        <NumberField label="Z" value={node.transform.position[2]} step={gridStep} onChange={(v) => handlePosChange(2, v)} />
      </div>

      <div className="bf-section">
        <div className="bf-section-header">Rotation (deg)</div>
        <NumberField label="X" value={node.transform.rotation[0]} step={gridStep} unit="°" onChange={(v) => handleRotChange(0, v)} />
        <NumberField label="Y" value={node.transform.rotation[1]} step={gridStep} unit="°" onChange={(v) => handleRotChange(1, v)} />
        <NumberField label="Z" value={node.transform.rotation[2]} step={gridStep} unit="°" onChange={(v) => handleRotChange(2, v)} />
      </div>

      {/* Organic join: smooth, rounded fusion where the group's solid parts meet */}
      <OrganicJoinSection node={node} />

      {/* B-rep edge fillets (work on the group's combined boolean geometry) */}
      <FilletsSection node={node} />
      <PrintCheckSection node={node} />
      <WallCheckSection node={node} />

      {/* Shell / hollow */}
      <ShellSection node={node} ids={[node.id]} />

      <div className="bf-section">
        <button className="bf-btn bf-btn-danger" style={{ width: '100%' }} onClick={ungroup}>
          Ungroup ({node.children.length} children)
        </button>
      </div>
    </div>
  )
}

// ── Pattern section (any non-empty selection) ─────────────────────

function PatternSection({ ids }: { ids: string[] }) {
  const patternFn = useStore((s) => s.pattern)
  const [patMode, setPatMode] = useState<'linear' | 'circular'>('linear')
  const [patCount, setPatCount] = useState(4)
  const [patAxis, setPatAxis] = useState<0 | 1 | 2>(0)
  const [patSpacing, setPatSpacing] = useState(10)
  const [patAngle, setPatAngle] = useState(360)
  const [patCx, setPatCx] = useState(0)
  const [patCy, setPatCy] = useState(0)

  const handlePattern = () => {
    patternFn({
      mode: patMode,
      count: patCount,
      axis: patAxis,
      spacing: patSpacing,
      center: [patCx, patCy, 0],
      angle: patAngle,
    })
  }

  return (
    <div className="bf-section">
      <div className="bf-section-header">Pattern</div>
      <div data-bf="pattern" className="bf-flex-row" style={{ gap: 4, padding: '4px 10px 6px', flexWrap: 'wrap', alignItems: 'center' }}>
        <button data-pat="linear" className="bf-btn" style={{ fontSize: 10, opacity: patMode === 'linear' ? 1 : 0.6 }} onClick={() => setPatMode('linear')}>linear</button>
        <button data-pat="circular" className="bf-btn" style={{ fontSize: 10, opacity: patMode === 'circular' ? 1 : 0.6 }} onClick={() => setPatMode('circular')}>circular</button>
        <span className="bf-field-label" style={{ fontSize: 10 }}>n</span>
        <input data-pat="count" type="number" min={2} max={100} value={patCount} onChange={(e) => setPatCount(Number(e.target.value))} style={{ width: 48, fontSize: 11 }} />
        {patMode === 'linear' ? (
          <>
            <select data-pat="axis" value={patAxis} onChange={(e) => setPatAxis(Number(e.target.value) as 0 | 1 | 2)} style={{ fontSize: 11 }}>
              <option value={0}>X</option>
              <option value={1}>Y</option>
              <option value={2}>Z</option>
            </select>
            <span className="bf-field-label" style={{ fontSize: 10 }}>mm</span>
            <input data-pat="spacing" type="number" value={patSpacing} onChange={(e) => setPatSpacing(Number(e.target.value))} style={{ width: 56, fontSize: 11 }} />
          </>
        ) : (
          <>
            <span className="bf-field-label" style={{ fontSize: 10 }}>deg</span>
            <input data-pat="angle" type="number" value={patAngle} onChange={(e) => setPatAngle(Number(e.target.value))} style={{ width: 56, fontSize: 11 }} />
            <span className="bf-field-label" style={{ fontSize: 10 }}>cx</span>
            <input data-pat="cx" type="number" value={patCx} onChange={(e) => setPatCx(Number(e.target.value))} style={{ width: 56, fontSize: 11 }} />
            <span className="bf-field-label" style={{ fontSize: 10 }}>cy</span>
            <input data-pat="cy" type="number" value={patCy} onChange={(e) => setPatCy(Number(e.target.value))} style={{ width: 56, fontSize: 11 }} />
          </>
        )}
        <button data-pat="apply" className="bf-btn" style={{ fontSize: 10 }} disabled={ids.length === 0} title={ids.length === 0 ? 'Select objects first' : `Pattern the selection: ${patMode}, ${patCount} total`} onClick={handlePattern}>apply</button>
      </div>
    </div>
  )
}

// ── Multi-selection Inspector ──────────────────────────────────────

function MultiInspector({
  ids, doc, solidMode, onSolidModeChange, gridStep, showPalette, onShowPaletteChange,
}: {
  ids: string[]
  doc: any
  solidMode: 'solid' | 'hole'
  onSolidModeChange: (m: 'solid' | 'hole') => void
  gridStep: number
  showPalette: boolean
  onShowPaletteChange: (v: boolean) => void
}) {
  const setHole = useStore((s) => s.setHole)
  const mirror = useStore((s) => s.mirror)
  const alignFn = useStore((s) => s.align)
  const distributeFn = useStore((s) => s.distribute)
  const dropToWorkplane = useStore((s) => s.dropToWorkplane)
  const updateNodes = useStore((s) => s.updateNodes)

  const [distMode, setDistMode] = useState<'centers' | 'gaps'>('centers')

  const handleSetHole = () => {
    const newMode = solidMode === 'solid' ? 'hole' : 'solid'
    onSolidModeChange(newMode)
    setHole(newMode === 'hole')
  }

  const handleColor = (color: string) => {
    const patches: Record<string, { color: string }> = {}
    for (const id of ids) patches[id] = { color }
    updateNodes(patches)
    onShowPaletteChange(false)
  }

  const handleAlign = (axis: 0 | 1 | 2, mode: 'min' | 'center' | 'max') => {
    const bboxes: Record<string, { min: [number, number, number]; max: [number, number, number] }> = {}
    for (const id of ids) {
      const bb = worldBBox(doc, id)
      bboxes[id] = { min: [bb.min[0], bb.min[1], bb.min[2]] as [number, number, number], max: [bb.max[0], bb.max[1], bb.max[2]] as [number, number, number] }
    }
    alignFn(axis, mode, bboxes)
  }

  const handleDistribute = (axis: 0 | 1 | 2, mode: 'centers' | 'gaps') => {
    const bboxes: Record<string, { min: [number, number, number]; max: [number, number, number] }> = {}
    for (const id of ids) {
      const bb = worldBBox(doc, id)
      bboxes[id] = { min: [bb.min[0], bb.min[1], bb.min[2]] as [number, number, number], max: [bb.max[0], bb.max[1], bb.max[2]] as [number, number, number] }
    }
    distributeFn(axis, mode, bboxes)
  }

  const handleMirror = (axis: 0 | 1 | 2) => {
    mirror(axis)
  }

  const handleDrop = () => {
    const bboxes: Record<string, { min: [number, number, number]; max: [number, number, number] }> = {}
    for (const id of ids) {
      const bb = worldBBox(doc, id)
      bboxes[id] = { min: [bb.min[0], bb.min[1], bb.min[2]] as [number, number, number], max: [bb.max[0], bb.max[1], bb.max[2]] as [number, number, number] }
    }
    dropToWorkplane(bboxes)
  }

  // Combined world bbox for all selected nodes.
  let combMin: [number, number, number] = [Infinity, Infinity, Infinity]
  let combMax: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  let hasBBox = false
  for (const id of ids) {
    try {
      const bb = worldBBox(doc, id)
      combMin = [Math.min(combMin[0], bb.min[0]), Math.min(combMin[1], bb.min[1]), Math.min(combMin[2], bb.min[2])]
      combMax = [Math.max(combMax[0], bb.max[0]), Math.max(combMax[1], bb.max[1]), Math.max(combMax[2], bb.max[2])]
      hasBBox = true
    } catch { /* skip */ }
  }

  return (
    <div className="bf-panel" style={{ border: 'none', borderRadius: 0, height: '100%' }}>
      <div className="bf-section">
        <div className="bf-section-header">{ids.length} objects selected</div>
      </div>

      {/* Combined bbox */}
      {hasBBox && (
        <div className="bf-section">
          <div className="bf-section-header">Combined size (mm)</div>
          <div className="bf-field">
            <span className="bf-field-label">W</span>
            <input className="bf-input bf-input-sm" type="text" value={(combMax[0] - combMin[0]).toFixed(1)} readOnly style={{ color: '#888', cursor: 'default' }} />
            <span className="bf-input-unit">mm</span>
          </div>
          <div className="bf-field">
            <span className="bf-field-label">D</span>
            <input className="bf-input bf-input-sm" type="text" value={(combMax[1] - combMin[1]).toFixed(1)} readOnly style={{ color: '#888', cursor: 'default' }} />
            <span className="bf-input-unit">mm</span>
          </div>
          <div className="bf-field">
            <span className="bf-field-label">H</span>
            <input className="bf-input bf-input-sm" type="text" value={(combMax[2] - combMin[2]).toFixed(1)} readOnly style={{ color: '#888', cursor: 'default' }} />
            <span className="bf-input-unit">mm</span>
          </div>
        </div>
      )}

      {/* Solid / Hole */}
      <div className="bf-solid-hole">
        <button className={solidMode === 'solid' ? 'active' : ''} onClick={() => { onSolidModeChange('solid'); setHole(false) }}>Solid</button>
        <button className={solidMode === 'hole' ? 'active' : ''} onClick={handleSetHole}>Hole</button>
      </div>

      {/* Color */}
      <div className="bf-color-row">
        <button className="bf-color-swatch" style={{ background: doc.nodes[ids[0]]?.color || '#ccc' }} onClick={() => onShowPaletteChange(!showPalette)}>
          <input type="color" value={doc.nodes[ids[0]]?.color || '#ccc'} onChange={(e) => handleColor(e.target.value)} />
        </button>
        {showPalette && (
          <div className="bf-color-palette" style={{ position: 'absolute', background: '#fff', border: '1px solid #dde3ea', borderRadius: 6, padding: 6, zIndex: 100, boxShadow: '0 4px 12px rgba(0,0,0,0.15)' }}>
            {PRESET_COLORS.map((c) => (
              <button key={c} style={{ background: c }} onClick={() => handleColor(c)} />
            ))}
          </div>
        )}
      </div>

      {/* Align */}
      <div className="bf-section">
        <div className="bf-section-header">Align</div>
        <div className="bf-align-grid">
          <div className="bf-align-label">X</div>
          <button className="bf-align-btn" title="Align to min X" onClick={() => handleAlign(0, 'min')}>{ALIGN_MIN}</button>
          <button className="bf-align-btn" title="Align to center X" onClick={() => handleAlign(0, 'center')}>{ALIGN_CX}</button>
          <button className="bf-align-btn" title="Align to max X" onClick={() => handleAlign(0, 'max')}>{ALIGN_MAX}</button>

          <div className="bf-align-label">Y</div>
          <button className="bf-align-btn" title="Align to min Y" onClick={() => handleAlign(1, 'min')}>{ALIGN_MIN}</button>
          <button className="bf-align-btn" title="Align to center Y" onClick={() => handleAlign(1, 'center')}>{ALIGN_CX}</button>
          <button className="bf-align-btn" title="Align to max Y" onClick={() => handleAlign(1, 'max')}>{ALIGN_MAX}</button>

          <div className="bf-align-label">Z</div>
          <button className="bf-align-btn" title="Align to min Z" onClick={() => handleAlign(2, 'min')}>{ALIGN_MIN}</button>
          <button className="bf-align-btn" title="Align to center Z" onClick={() => handleAlign(2, 'center')}>{ALIGN_CX}</button>
          <button className="bf-align-btn" title="Align to max Z" onClick={() => handleAlign(2, 'max')}>{ALIGN_MAX}</button>
        </div>

        {/* Distribute — evenly space 3+ objects (centers or equal gaps) */}
        <div data-bf="distribute" className="bf-flex-row" style={{ gap: 4, padding: '4px 10px 2px' }}>
          <span className="bf-field-label" style={{ fontSize: 11, color: 'var(--bf-header)', marginRight: 'auto' }}>DISTRIBUTE</span>
          <button data-axis="X" className="bf-btn" style={{ fontSize: 10 }} disabled={ids.length < 3} title={ids.length < 3 ? 'Select 3 or more objects' : `Space evenly along X (${distMode === 'centers' ? 'equal center spacing' : 'equal gaps'}). The two outermost parts stay put; overlapping parts are spread out with 5 mm gaps.`} onClick={() => handleDistribute(0, distMode)}>X</button>
          <button data-axis="Y" className="bf-btn" style={{ fontSize: 10 }} disabled={ids.length < 3} title={ids.length < 3 ? 'Select 3 or more objects' : `Space evenly along Y (${distMode === 'centers' ? 'equal center spacing' : 'equal gaps'}). The two outermost parts stay put; overlapping parts are spread out with 5 mm gaps.`} onClick={() => handleDistribute(1, distMode)}>Y</button>
          <button data-axis="Z" className="bf-btn" style={{ fontSize: 10 }} disabled={ids.length < 3} title={ids.length < 3 ? 'Select 3 or more objects' : `Space evenly along Z (${distMode === 'centers' ? 'equal center spacing' : 'equal gaps'}). The two outermost parts stay put; overlapping parts are spread out with 5 mm gaps.`} onClick={() => handleDistribute(2, distMode)}>Z</button>
        </div>
        <div className="bf-flex-row" style={{ gap: 4, padding: '0 10px 8px' }}>
          <button
            className="bf-btn"
            style={{ fontSize: 10, opacity: distMode === 'centers' ? 1 : 0.6 }}
            onClick={() => setDistMode('centers')}
          >by centers</button>
          <button
            className="bf-btn"
            style={{ fontSize: 10, opacity: distMode === 'gaps' ? 1 : 0.6 }}
            onClick={() => setDistMode('gaps')}
          >by gaps</button>
        </div>
      </div>

      {/* Pattern — linear & circular arrays of the selection */}
      <PatternSection ids={ids} />

      {/* Mirror */}
      <div className="bf-section">
        <div className="bf-section-header">Mirror</div>
        <div className="bf-flex-row" style={{ gap: 4 }}>
          <button className="bf-btn" onClick={() => handleMirror(0)}>X</button>
          <button className="bf-btn" onClick={() => handleMirror(1)}>Y</button>
          <button className="bf-btn" onClick={() => handleMirror(2)}>Z</button>
        </div>
      </div>

      {/* Drop */}
      <div className="bf-section">
        <button className="bf-btn" style={{ width: '100%' }} onClick={handleDrop}>Drop to Workplane</button>
      </div>

      {/* Shell / hollow — applies to every selected node */}
      <ShellSection node={{ id: ids[0], hole: ids.every((i) => doc.nodes[i]?.hole) }} ids={ids} />
    </div>
  )
}

// ── Field components ───────────────────────────────────────────────

function NumberField({ label, value, step, unit = 'mm', onChange }: {
  label: string
  value: number
  step: number
  unit?: string
  onChange: (v: number) => void
}) {
  const [draft, setDraft] = useState(String(value))
  const prev = useRef(value)

  useEffect(() => {
    setDraft(String(value))
    prev.current = value
  }, [value])

  const commit = () => {
    const n = parseFloat(draft)
    if (!isNaN(n)) {
      onChange(n)
      prev.current = n
    } else {
      setDraft(String(prev.current))
    }
  }

  return (
    <div className="bf-field">
      <span className="bf-field-label">{label}</span>
      <input
        className="bf-input bf-input-sm"
        type="number"
        step={step}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur() } }}
      />
      <span className="bf-input-unit">{unit}</span>
    </div>
  )
}

function ParamField({ spec, value, onChange }: {
  spec: { key: string; label: string; type: string; default: ParamValue; min?: number; max?: number; step?: number; options?: string[] }
  value: ParamValue
  onChange: (v: ParamValue) => void
}) {
  const [draft, setDraft] = useState('')
  const prev = useRef(value)

  useEffect(() => {
    setDraft(String(value))
    prev.current = value
  }, [value])

  const commit = () => {
    if (spec.type === 'number' || spec.type === 'int') {
      const n = parseFloat(draft)
      if (!isNaN(n)) {
        const final = spec.type === 'int' ? Math.round(n) : n
        onChange(spec.type === 'int' ? Math.round(n) : n)
        prev.current = final
      } else {
        setDraft(String(prev.current))
      }
    } else {
      onChange(draft)
      prev.current = draft
    }
  }

  if (spec.type === 'boolean') {
    return (
      <div className="bf-field">
        <span className="bf-field-label" title={spec.label}>{spec.label}</span>
        <input
          type="checkbox"
          checked={!!value}
          onChange={(e) => onChange(e.target.checked)}
        />
      </div>
    )
  }

  if (spec.type === 'select' && spec.options) {
    return (
      <div className="bf-field">
        <span className="bf-field-label" title={spec.label}>{spec.label}</span>
        <select
          className="bf-input"
          value={String(value)}
          onChange={(e) => onChange(e.target.value)}
          onBlur={commit}
        >
          {spec.options.map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </select>
      </div>
    )
  }

  // number / int / string
  return (
    <div className="bf-field">
      <span className="bf-field-label" title={spec.label}>{spec.label}</span>
      <input
        className="bf-input"
        type={spec.type === 'string' ? 'text' : 'number'}
        step={spec.step ?? (spec.type === 'int' ? 1 : undefined)}
        min={spec.min}
        max={spec.max}
        title={spec.label}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
      />
    </div>
  )
}

// ---------- Print check (overhang analysis) ----------
type PrintCheckUiResult =
  | { ok: true; stats: { flaggedPct: number; worstTiltDeg: number; flaggedTris: number }; thresholdDeg: number }
  | { ok: false; reason: string }

function PrintCheckSection({ node }: { node: ShapeNode | GroupNode }) {
  const [threshold, setThreshold] = useState(45)
  const [result, setResult] = useState<PrintCheckUiResult | null>(null)
  const [busy, setBusy] = useState(false)

  const run = useCallback(async () => {
    setBusy(true)
    try {
      const r = await (window as any).__bf?.runPrintCheck?.(node.id, threshold)
      setResult(r ?? { ok: false, reason: 'viewport not ready' })
    } finally {
      setBusy(false)
    }
  }, [node.id, threshold])

  const clear = useCallback(() => {
    (window as any).__bf?.clearPrintCheck?.()
    setResult(null)
  }, [])

  // The red overlay is a snapshot of this node's geometry. Every edit swaps in a
  // new node object (and moving/resizing invalidates the snapshot), and losing
  // the selection unmounts this section — either way the overlay is stale, so
  // drop it and the shown result instead of leaving it pinned to the old shape.
  useEffect(() => {
    return () => {
      ;(window as any).__bf?.clearPrintCheck?.()
      setResult(null)
    }
  }, [node])

  return (
    <div className="bf-section" data-bf="print-check">
      <div className="bf-section-header">PRINT CHECK</div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '2px 0', flexWrap: 'wrap' }}>
        <select
          value={threshold}
          onChange={(e) => setThreshold(Number(e.target.value))}
          aria-label="Overhang threshold"
          style={{ fontSize: 11 }}
        >
          <option value={30}>30°</option>
          <option value={45}>45°</option>
          <option value={60}>60°</option>
        </select>
        <button className="bf-btn" onClick={run}>
          {busy ? 'Checking…' : 'Check overhangs'}
        </button>
        {result && (
          <button className="bf-btn" onClick={clear}>
            Clear overlay
          </button>
        )}
      </div>
      {result?.ok && (
        <div
          data-bf="print-check-stats"
          style={{ fontSize: 11, color: '#4a5568', padding: '2px 0' }}
        >
          {result.stats.flaggedPct > 0.05
            ? `${result.stats.flaggedPct.toFixed(1)}% of down-facing area exceeds ${result.thresholdDeg}° · worst tilt ${result.stats.worstTiltDeg.toFixed(0)}° — needs supports`
            : 'No overhangs beyond the threshold — printable as-is'}
        </div>
      )}
      {result && result.ok === false && (
        <div style={{ fontSize: 11, color: '#e5484d', padding: '2px 0' }}>{(result as { reason: string }).reason}</div>
      )}
    </div>
  )
}
