// CanCAD — "My designs" dashboard overlay component.
// Standalone: the orchestrator will wire it into the app later.

import { useState, useCallback, useRef, useEffect } from 'react'
import { listDesigns, loadDesign, renameDesign, duplicateDesign, loadThumbnail, saveThumbnail, saveDesign, type StorageAdapter } from '../io/autosave'
import { deleteDesignWithVersions } from '../io/versionHistory'
import { emptyDoc } from '../model/types'
import { Versions } from './Versions'
import './panels/Dashboard.css'

export interface DashboardProps {
  onOpen(id: string): void
  onNew(): void
  onClose(): void
  storage?: StorageAdapter
}

interface DesignEntry {
  id: string
  name: string
  updatedAt: string
}

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const secs = Math.floor(diff / 1000)
  if (secs < 60) return 'just now'
  const mins = Math.floor(secs / 60)
  if (mins < 60) return `${mins} min ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs} hr ago`
  const days = Math.floor(hrs / 24)
  return `${days} day${days > 1 ? 's' : ''} ago`
}

function generateId(): string {
  return `id_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

export function Dashboard({ onOpen, onNew, onClose, storage }: DashboardProps) {
  const [designs, setDesigns] = useState<DesignEntry[]>([])
  const [thumbs, setThumbs] = useState<Record<string, string | null>>({})
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [versionsFor, setVersionsFor] = useState<string | null>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)

  // Refresh list after mutations (async IndexedDB).
  const refresh = useCallback(async () => {
    const list = await listDesigns(storage)
    setDesigns(list.map((d) => ({ id: d.id, name: d.name, updatedAt: d.updatedAt })))
  }, [storage])

  // Load the list on mount.
  useEffect(() => {
    void refresh()
  }, [refresh])

  // Load thumbnails asynchronously as the design list changes.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const map: Record<string, string | null> = {}
      for (const d of designs) {
        map[d.id] = await loadThumbnail(d.id, storage)
      }
      if (!cancelled) setThumbs(map)
    })()
    return () => { cancelled = true }
  }, [designs, storage])

  const handleDelete = useCallback(
    async (id: string) => {
      if (confirm('Delete this design?')) {
        // Also wipes the design's version history, so snapshots don't linger
        // in storage after the design is gone.
        await deleteDesignWithVersions(id, storage)
        await refresh()
      }
    },
    [storage, refresh],
  )

  const handleDuplicate = useCallback(
    async (id: string) => {
      try {
        const newId = await duplicateDesign(id, storage)
        await refresh()
        return newId
      } catch (err) {
        alert(`Failed to duplicate: ${(err as Error).message}`)
        return null
      }
    },
    [storage, refresh],
  )

  const handleRenameStart = useCallback((design: DesignEntry) => {
    setRenamingId(design.id)
    setRenameValue(design.name)
    setTimeout(() => renameInputRef.current?.focus(), 0)
  }, [])

  const handleRenameSubmit = useCallback(async () => {
    if (renamingId && renameValue.trim()) {
      await renameDesign(renamingId, renameValue.trim(), storage)
      await refresh()
    }
    setRenamingId(null)
  }, [renamingId, renameValue, storage, refresh])

  const handleNew = useCallback(async () => {
    // Create a minimal doc and save it, then open it.
    const id = generateId()
    const doc = emptyDoc('Untitled design')
    await saveDesign(id, doc, storage)
    await refresh()
    onOpen(id)
  }, [storage, refresh, onOpen])

  return (
    <div className="bf-dashboard" role="dialog" aria-label="My designs">
      <div className="bf-dashboard-header">
        <span className="bf-dashboard-title">My designs</span>
        <button className="bf-dashboard-close" onClick={onClose} aria-label="Close">
          &times;
        </button>
      </div>

      <div className="bf-dashboard-body">
        <div className="bf-dashboard-grid">
          {/* New design card */}
          <button className="bf-design-card-new" onClick={onNew}>
            <span className="bf-design-card-new-icon">+</span>
            <span className="bf-design-card-new-label">New design</span>
          </button>

          {/* Existing design cards */}
          {designs.map((design) => {
            const thumb = thumbs[design.id] ?? null
            const isRenaming = renamingId === design.id

            return (
              <div className="bf-design-card" key={design.id}>
                <div className="bf-design-card-thumb">
                  {thumb ? (
                    <img src={thumb} alt={design.name} />
                  ) : (
                    <span className="bf-placeholder">&#9635;</span>
                  )}
                </div>
                <div className="bf-design-card-info">
                  {isRenaming ? (
                    <input
                      ref={renameInputRef}
                      className="bf-design-card-name-input"
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={handleRenameSubmit}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleRenameSubmit()
                        if (e.key === 'Escape') setRenamingId(null)
                      }}
                    />
                  ) : (
                    <div
                      className="bf-design-card-name"
                      title={design.name}
                      onDoubleClick={() => handleRenameStart(design)}
                    >
                      {design.name}
                    </div>
                  )}
                  <div className="bf-design-card-meta">
                    edited {timeAgo(design.updatedAt)}
                  </div>
                  <div className="bf-design-card-actions">
                    <button className="bf-btn bf-btn-accent" onClick={() => onOpen(design.id)}>
                      Open
                    </button>
                    <button className="bf-btn" onClick={() => handleRenameStart(design)}>
                      Rename
                    </button>
                    <button className="bf-btn" onClick={() => handleDuplicate(design.id)}>
                      Duplicate
                    </button>
                    <button
                      className="bf-btn"
                      data-bf="versions-toggle"
                      onClick={() => setVersionsFor(versionsFor === design.id ? null : design.id)}
                    >
                      Versions
                    </button>
                    <button className="bf-btn bf-btn-danger" onClick={() => handleDelete(design.id)}>
                      Delete
                    </button>
                  </div>
                  {versionsFor === design.id && (
                    <Versions
                      designId={design.id}
                      storage={storage}
                      onRestored={() => onOpen(design.id)}
                    />
                  )}
                </div>
              </div>
            )
          })}

          {designs.length === 0 && (
            <div className="bf-dashboard-empty">
              <span className="bf-dashboard-empty-icon">&#128193;</span>
              <span>No saved designs yet</span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
