// BoolForge — Shape Library panel (right side).
// Grid of shape tiles; click or drag to add shapes.
import { useState } from 'react'
import { useStore } from '../../model/store'
import { SHAPE_LIST, SHAPES } from '../../geometry/shapes'
import type { ShapeKind } from '../../model/types'
import { ShapeIcon } from './icons'
import './panels.css'

export default function ShapeLibrary() {
  const addShape = useStore((s) => s.addShape)
  const [dragging, setDragging] = useState<string | null>(null)

  const groups = { basic: [] as typeof SHAPE_LIST, extra: [] as typeof SHAPE_LIST, text: [] as typeof SHAPE_LIST }
  for (const def of SHAPE_LIST) {
    if (def.category in groups) (groups[def.category] as any).push(def)
    else groups.extra.push(def)
  }

  const handleAdd = (kind: ShapeKind) => {
    const def = SHAPES[kind]
    if (!def) return
    const n = Object.values(useStore.getState().doc.nodes).filter((n) => n.parentId === null).length
    const x = 25 * (n % 6)
    const y = -25 * Math.floor(n / 6)
    addShape({
      kind,
      size: def.defaultSize,
      color: def.defaultColor,
      transform: { position: [x, y, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number] },
    })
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
    <div className="bf-panel">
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
