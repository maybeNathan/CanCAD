// CanCAD — WALL CHECK inspector section: minimum wall thickness analysis
// (inward raycast) with an amber viewport overlay on thin faces.
// Companion to PRINT CHECK (overhangs); both live under the fillets section.
import React, { useState, useCallback, useEffect } from 'react'
import type { ShapeNode, GroupNode } from '../../model/types'
import './panels.css'

type WallCheckUiResult =
  | {
      ok: true
      stats: {
        flaggedTris: number
        flaggedPct: number
        minThicknessMm: number
        sampledTris: number
        triCount: number
      }
      minWallMm: number
    }
  | { ok: false; reason: string }

// "checked 6,000 of 48,212 faces" — only shown when the analysis had to sample.
function sampledLabel(stats: { sampledTris: number; triCount: number }): string {
  return `checked ${stats.sampledTris.toLocaleString('en-US')} of ${stats.triCount.toLocaleString('en-US')} faces`
}

export function WallCheckSection({ node }: { node: ShapeNode | GroupNode }) {
  const [minWall, setMinWall] = useState(1.2)
  const [result, setResult] = useState<WallCheckUiResult | null>(null)
  const [busy, setBusy] = useState(false)

  const run = useCallback(async () => {
    setBusy(true)
    try {
      const r = await (window as any).__bf?.runWallCheck?.(node.id, minWall)
      setResult(r ?? { ok: false, reason: 'viewport not ready' })
    } finally {
      setBusy(false)
    }
  }, [node.id, minWall])

  const clear = useCallback(() => {
    ;(window as any).__bf?.clearWallCheck?.()
    setResult(null)
  }, [])

  // Same lifecycle as PRINT CHECK: the amber overlay snapshots this node's
  // geometry, so an edit (new node object) or losing the selection (unmount)
  // clears it and the result rather than leaving a stale warning on screen.
  useEffect(() => {
    return () => {
      ;(window as any).__bf?.clearWallCheck?.()
      setResult(null)
    }
  }, [node])

  return (
    <div className="bf-section" data-bf="wall-check">
      <div className="bf-section-header">WALL CHECK</div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '2px 0', flexWrap: 'wrap' }}>
        <select
          value={minWall}
          onChange={(e) => setMinWall(Number(e.target.value))}
          aria-label="Minimum wall thickness"
          style={{ fontSize: 11 }}
        >
          <option value={0.8}>0.8 mm</option>
          <option value={1.2}>1.2 mm</option>
          <option value={2}>2 mm</option>
          <option value={3}>3 mm</option>
        </select>
        <button className="bf-btn" onClick={run}>
          {busy ? 'Checking…' : 'Check walls'}
        </button>
        {result && (
          <button className="bf-btn" onClick={clear}>
            Clear overlay
          </button>
        )}
      </div>
      {result?.ok && (
        <div
          data-bf="wall-check-stats"
          style={{ fontSize: 11, color: '#4a5568', padding: '2px 0' }}
        >
          {result.stats.flaggedTris > 0
            ? `min wall ${result.stats.minThicknessMm.toFixed(2)} mm · ${result.stats.flaggedPct.toFixed(1)}% of sampled area below ${result.minWallMm} mm — too thin to print`
            : `No walls below ${result.minWallMm} mm (thinnest ${
                Number.isFinite(result.stats.minThicknessMm)
                  ? result.stats.minThicknessMm.toFixed(2) + ' mm'
                  : 'n/a'
              }) — printable`}
          {result.stats.sampledTris < result.stats.triCount && (
            <span style={{ opacity: 0.75 }}> · {sampledLabel(result.stats)}</span>
          )}
        </div>
      )}
      {result && result.ok === false && (
        <div style={{ fontSize: 11, color: '#e5484d', padding: '2px 0' }}>
          {(result as { reason: string }).reason}
        </div>
      )}
    </div>
  )
}