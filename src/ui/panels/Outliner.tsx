// BoolForge — Outliner panel (left side).
// Lists the document tree: rootOrder with expandable groups.
import { useState, useCallback, useRef } from 'react'
import { useStore } from '../../model/store'
import type { DocNode, GroupNode } from '../../model/types'
import './panels.css'

// SVG icons (JSX elements — rendered via <button>{icon}</button>)
const EYE_ON = <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 3C3.5 3 1 8 1 8s2.5 5 7 5 7-5 7-5-2.5-5-7-5zm0 8a3 3 0 110-6 3 3 0 010 6z"/></svg>
const EYE_OFF = <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M13.9 2.1C11.5.4 9 0 8 0 3.5 0 1 8 1 8s2.5 5 7 5c1.2 0 2.3-.3 3.3-.8l3.2 3.2 1.1-1.1L13.9 2.1zM8 11a3 3 0 110-6 3 3 0 010 6zm4.2-4.8l-1.3-1.3c.1-.3.1-.6.1-.9 0-1.7-1.3-3-3-3-.3 0-.6 0-.9.1L12.2 7c.1-.3.1-.6.1-.9 0-.3 0-.6-.1-.9l1.3 1.3c.3.5.5 1 .5 1s-2.5 5-7 5c-.3 0-.6 0-.9-.1l1.5 1.5c.3 0 .6.1.9.1 4.5 0 7-5 7-5 0 0-.2-.5-.5-1z"/></svg>
const LOCK_ON = <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M12 6V4a4 4 0 00-8 0v2H3v9h10V6h-1zm-6-2a2 2 0 114 0v2H6V4zm1 6a1 1 0 102 0 1 1 0 00-2 0zm4 0a1 1 0 102 0 1 1 0 00-2 0z"/></svg>
const LOCK_OFF = <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M12 6V4a4 4 0 00-8 0v2H3v9h10V6h-1zm-6-2a2 2 0 114 0v2H6V4zm2 6a1 1 0 102 0 1 1 0 00-2 0z"/></svg>
const CARET = <svg width="10" height="10" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
const CARET_OPEN = <svg width="10" height="10" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>

export default function Outliner() {
  const doc = useStore((s) => s.doc)
  const selection = useStore((s) => s.selection)
  const select = useStore((s) => s.select)
  const toggleSelect = useStore((s) => s.toggleSelect)
  const updateNode = useStore((s) => s.updateNode)

  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')
  const editRef = useRef<HTMLInputElement>(null)

  const handleSelect = useCallback((id: string, e: React.MouseEvent) => {
    if (e.detail === 2) {
      // Double-click: start editing
      setEditing(id)
      setEditValue(doc.nodes[id]?.name ?? '')
      return
    }
    if (e.shiftKey) {
      const last = selection.length > 0 ? selection[selection.length - 1] : null
      if (last) {
        const ids = [...doc.rootOrder, ...Object.values(doc.nodes).filter((n) => n.type === 'shape' || n.type === 'group').map((n) => n.id)]
        const startIdx = ids.indexOf(last)
        const endIdx = ids.indexOf(id)
        if (startIdx >= 0 && endIdx >= 0) {
          const lo = Math.min(startIdx, endIdx)
          const hi = Math.max(startIdx, endIdx)
          select(ids.slice(lo, hi + 1))
          return
        }
      }
    }
    if (e.ctrlKey || e.metaKey) {
      toggleSelect(id)
    } else {
      select([id])
    }
  }, [doc, selection, select, toggleSelect])

  const handleRename = useCallback(() => {
    if (editing && editValue.trim()) {
      updateNode(editing, { name: editValue.trim() })
    }
    setEditing(null)
  }, [editing, editValue, updateNode])

  const toggleExpand = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const toggleHidden = useCallback((id: string) => {
    const node = doc.nodes[id]
    if (!node) return
    updateNode(id, { hidden: !node.hidden })
  }, [doc, updateNode])

  const toggleLocked = useCallback((id: string) => {
    const node = doc.nodes[id]
    if (!node) return
    updateNode(id, { locked: !node.locked })
  }, [doc, updateNode])

  const isSelected = (id: string) => selection.includes(id)

  // Render tree recursively
  const renderNode = (id: string, depth: number) => {
    const node = doc.nodes[id]
    if (!node) return null
    const isGroup = node.type === 'group'
    const isExpanded = expanded.has(id)
    const isEditing = editing === id
    const isSel = isSelected(id)

    const colorDot: React.CSSProperties = node.hole
      ? { background: `repeating-linear-gradient(45deg, ${node.color}, ${node.color} 1px, #e8ecf0 1px, #e8ecf0 3px)` }
      : { background: node.color }

    return (
      <>
        <div
          className={`bf-outliner-row${isSel ? ' selected' : ''}`}
          style={{ paddingLeft: `${6 + depth * 16}px` }}
          onClick={(e) => handleSelect(id, e)}
        >
          {isGroup && (
            <span className="bf-caret" onClick={(e) => { e.stopPropagation(); toggleExpand(id) }}>
              {isExpanded ? CARET_OPEN : CARET}
            </span>
          )}
          {!isGroup && <span style={{ width: 14 }} />}
          <span className="bf-dot" style={colorDot} />
          {isEditing ? (
            <input
              ref={editRef}
              className="bf-outliner-row .bf-name-input"
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              onBlur={handleRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleRename()
                if (e.key === 'Escape') setEditing(null)
              }}
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <span className="bf-name" title={node.name}>{node.name}</span>
          )}
          {node.shell && (
            <span
              className="bf-shell-badge"
              title={`Shell: ${node.shell.thickness} mm wall, open ${node.shell.open}`}
            >
              shell {node.shell.thickness} mm
            </span>
          )}
          <button
            className="bf-icon-btn"
            onClick={(e) => { e.stopPropagation(); toggleHidden(id) }}
            title={node.hidden ? 'Show' : 'Hide'}
          >
            {node.hidden ? EYE_OFF : EYE_ON}
          </button>
          <button
            className="bf-icon-btn"
            onClick={(e) => { e.stopPropagation(); toggleLocked(id) }}
            title={node.locked ? 'Unlock' : 'Lock'}
          >
            {node.locked ? LOCK_ON : LOCK_OFF}
          </button>
        </div>
        {isGroup && isExpanded && (
          <>
            {((node as GroupNode).children || []).map((cid) => renderNode(cid, depth + 1))}
          </>
        )}
      </>
    )
  }

  return (
    <div className="bf-panel" style={{ border: 'none', borderRadius: 0, height: '100%' }}>
      <div className="bf-section" style={{ borderBottom: '1px solid #eef1f5' }}>
        <div className="bf-section-header">Outliner</div>
      </div>
      <div className="bf-outliner">
        {doc.rootOrder.map((id) => renderNode(id, 0))}
        {doc.rootOrder.length === 0 && (
          <div style={{ padding: '16px 10px', color: '#999', fontSize: '12px', textAlign: 'center' }}>
            No objects — add a shape from the library
          </div>
        )}
      </div>
    </div>
  )
}
