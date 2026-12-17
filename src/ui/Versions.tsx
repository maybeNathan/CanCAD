// CanCAD — version history panel for the designs dashboard (roadmap §6).
// Lists a design's user-named snapshots; snapshot the current saved state,
// restore (the current state is snapshotted first, so restores are undoable),
// or delete. Storage follows the autosave dual-path convention.

import { useCallback, useEffect, useState } from 'react'
import {
  listVersions,
  snapshotVersion,
  loadVersion,
  deleteVersion,
  type VersionMeta,
} from '../io/versionHistory'
import { loadDesign, saveDesign, type StorageAdapter } from '../io/autosave'

export interface VersionsProps {
  designId: string
  storage?: StorageAdapter
  /** Called after a successful restore — the host should open the design. */
  onRestored?(): void
}

function ago(dateStr: string): string {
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

function kb(bytes: number): string {
  return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`
}

export function Versions({ designId, storage, onRestored }: VersionsProps) {
  const [versions, setVersions] = useState<VersionMeta[]>([])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    setVersions(await listVersions(designId, storage))
  }, [designId, storage])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const handleSnapshot = useCallback(async () => {
    setBusy(true)
    try {
      const cur = await loadDesign(designId, storage)
      if (!cur) {
        alert('This design has not been saved yet — open it once so autosave creates a copy, then snapshot.')
        return
      }
      await snapshotVersion(designId, cur, name, storage)
      setName('')
      await refresh()
    } finally {
      setBusy(false)
    }
  }, [designId, storage, name, refresh])

  const handleRestore = useCallback(
    async (v: VersionMeta) => {
      if (!confirm(`Restore "${v.name}"? The current saved state is snapshotted first as "before restore".`)) return
      setBusy(true)
      try {
        const doc = await loadVersion(designId, v.id, storage)
        if (!doc) {
          alert('Version data is missing — cannot restore.')
          await refresh()
          return
        }
        const cur = await loadDesign(designId, storage)
        if (cur) await snapshotVersion(designId, cur, 'before restore', storage)
        await saveDesign(designId, doc, storage)
        onRestored?.()
      } finally {
        setBusy(false)
      }
    },
    [designId, storage, refresh, onRestored],
  )

  const handleDelete = useCallback(
    async (v: VersionMeta) => {
      if (!confirm(`Delete version "${v.name}"?`)) return
      await deleteVersion(designId, v.id, storage)
      await refresh()
    },
    [designId, storage, refresh],
  )

  return (
    <div className="bf-versions" data-bf="versions-panel">
      <div className="bf-versions-new">
        <input
          className="bf-versions-input"
          data-bf="version-name-input"
          placeholder="Name this version…"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleSnapshot()
          }}
        />
        <button
          className="bf-btn bf-btn-accent"
          data-bf="version-snapshot"
          onClick={() => void handleSnapshot()}
          disabled={busy}
        >
          Snapshot
        </button>
      </div>
      {versions.length === 0 && (
        <div className="bf-versions-empty">
          No versions yet — snapshot the current state to keep a named restore point.
        </div>
      )}
      {versions.map((v) => (
        <div className="bf-version-row" data-bf="version-row" key={v.id}>
          <div className="bf-version-info">
            <div className="bf-version-name" title={v.name}>{v.name}</div>
            <div className="bf-version-meta">
              {ago(v.createdAt)} · {kb(v.bytes)}
            </div>
          </div>
          <button className="bf-btn" onClick={() => void handleRestore(v)} disabled={busy}>
            Restore
          </button>
          <button className="bf-btn bf-btn-danger" onClick={() => void handleDelete(v)} disabled={busy}>
            Delete
          </button>
        </div>
      ))}
    </div>
  )
}