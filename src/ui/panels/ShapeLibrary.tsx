// BoolForge — Shape Library panel (right side).
// Grid of shape tiles; click or drag to add shapes.
import { useState } from 'react'
import { SHAPE_LIST } from '../../geometry/shapes'
import type { ShapeKind } from '../../model/types'
import { ShapeIcon } from './icons'
import './panels.css'

export default function ShapeLibrary() {
  const [dragging, setDragging] = useState<string | null>(null)

  const groups = { basic: [] as typeof SHAPE_LIST, extra: [] as typeof SHAPE_LIST, text: [] as typeof SHAPE_LIST }
  for (const def of SHAPE_LIST) {
    if (def.category in groups) (groups[def.category] as any).push(def)
    else groups.extra.push(def)
  }

  const handleAdd = (kind: ShapeKind) => {
    // Smart placement: screen-center workplane hit, snapped, spirals away
    // from existing nodes (see placeNewShape). Falls back to origin if the
    // viewport scene is not mounted yet.
    void (window as any).__bf?.placeNewShape?.(kind)
  }

  const handleDragStart = (kind: ShapeKind, e: React.DragEvent) => {
    setDragging(kind)
    // Set dataTransfer for the viewport to read
    const dt = e.dataTransfer
    if (dt) {
      dt.effectAllowed = 'copy'
      dt.setData('application/x-boolforge-shape', kind)
    }
  }

  return (
    <div className="bf-panel" style={{ border: 'none', borderRadius: 0, height: '100%' }}>
      {Object.entries(groups).map(([cat, defs]) => {
        if (defs.length === 0) return null
        return (
          <div key={cat}>
            <div className="bf-section">
              <div className="bf-section-header">{cat === 'basic' ? 'Basic Shapes' : cat === 'extra' ? 'Extra Shapes' : 'Text'}</div>
            </div>
            <div className="bf-shape-grid">
              {defs.map((def) => (
                <button
                  key={def.kind}
                  type="button"
                  className="bf-shape-tile"
                  draggable
                  onDragStart={(e) => handleDragStart(def.kind, e)}
                  onClick={() => handleAdd(def.kind)}
                  aria-label={def.label}
                  title={def.label}
                >
                  <ShapeIcon kind={def.kind} color={def.defaultColor} />
                  <span className="bf-shape-tile-label">{def.label}</span>
                </button>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}
