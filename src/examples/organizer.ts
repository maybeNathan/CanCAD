import { emptyDoc } from '../model/types'
import { addShape, groupNodes } from '../model/ops'
import type { Doc } from '../model/types'

export const meta = {
  id: 'organizer',
  title: 'Desk Organizer Tray',
  description: '100×60×30 mm tray with three compartments (2 mm walls and floor).',
}

export function build(): Doc {
  let doc = emptyDoc(meta.title)

  // Outer box
  doc = addShape(doc, {
    kind: 'box', size: [100, 60, 30],
  }).doc

  // Three vertical dividers (hole boxes)
  // Wall thickness = 2 mm, so interior = 96×56×28
  // Dividers at x = -26, -2, 22 (each 2 mm thick, 56 mm deep, 28 mm tall)
  // Span z from 0 to 28 (floor to ceiling)
  doc = addShape(doc, {
    kind: 'box', size: [2, 56, 28],
    transform: { position: [-26, 0, 0] },
    hole: true,
  }).doc
  doc = addShape(doc, {
    kind: 'box', size: [2, 56, 28],
    transform: { position: [-2, 0, 0] },
    hole: true,
  }).doc
  doc = addShape(doc, {
    kind: 'box', size: [2, 56, 28],
    transform: { position: [22, 0, 0] },
    hole: true,
  }).doc

  // Floor cutout (hole box through the bottom)
  // Removes the bottom 2 mm in the interior region
  doc = addShape(doc, {
    kind: 'box', size: [96, 56, 2],
    transform: { position: [0, 0, 0] },
    hole: true,
  }).doc

  // Group everything
  const ids = [...doc.rootOrder]
  const result = groupNodes(doc, ids)
  return result.doc
}
