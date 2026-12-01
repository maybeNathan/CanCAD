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

  // Three compartments (hole boxes): 2 mm outer walls, 2 mm floor, 2 mm dividers.
  // Interior width 96 mm minus two 2 mm dividers = 92 mm → three 92/3 mm pockets.
  // Pockets start at z = 2 (floor) and overshoot the top so the cut is clean.
  const pocketW = (100 - 2 * 2 - 2 * 2) / 3
  for (const i of [-1, 0, 1]) {
    doc = addShape(doc, {
      kind: 'box', size: [pocketW, 56, 30],
      transform: { position: [i * (pocketW + 2), 0, 2] },
      hole: true,
    }).doc
  }

  // Group everything
  const ids = [...doc.rootOrder]
  const result = groupNodes(doc, ids)
  return result.doc
}
