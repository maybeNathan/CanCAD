import { emptyDoc } from '../model/types'
import { addShape, groupNodes } from '../model/ops'
import type { Doc } from '../model/types'

export const meta = {
  id: 'phoneStand',
  title: 'Phone Stand',
  description: 'Base with 70° tilted back support, front lip, and cable slot cutout.',
}

export function build(): Doc {
  let doc = emptyDoc(meta.title)

  // Base: 80 × 70 × 5 mm
  doc = addShape(doc, {
    kind: 'box', size: [80, 70, 5],
  }).doc

  // Back support: wedge (tall side at local −X, slope down toward +X). Rotate −90° about Z
  // so the tall side is at the back (+Y) and the slope faces the front, where the phone leans.
  // Local size [slope length 50, width 80, height 60] → 80 wide (X) × 50 deep (Y) in the world.
  doc = addShape(doc, {
    kind: 'wedge', size: [50, 80, 60],
    transform: { position: [0, 10, 5], rotation: [0, 0, -90] },
  }).doc

  // Front lip: small box at front edge to keep phone from sliding off
  doc = addShape(doc, {
    kind: 'box', size: [80, 6, 15],
    transform: { position: [0, -32, 5] },
  }).doc

  // Cable slot: hole box through the base
  doc = addShape(doc, {
    kind: 'box', size: [20, 10, 6],
    transform: { position: [25, -25, 3] },
    hole: true,
  }).doc

  // Group everything
  const ids = [...doc.rootOrder]
  const result = groupNodes(doc, ids)
  return result.doc
}
