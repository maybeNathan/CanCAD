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

  // Back support: wedge tilted 70° about X
  // Wedge default: slope along +X, flat bottom. Rotate 90° about X
  // so slope goes along +Y (toward back of stand).
  doc = addShape(doc, {
    kind: 'wedge', size: [80, 50, 60],
    transform: { position: [0, 10, 5], rotation: [90, 0, 0] },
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
