import { emptyDoc } from '../model/types'
import { addShape, groupNodes } from '../model/ops'
import type { Doc } from '../model/types'

export const meta = {
  id: 'ring',
  title: 'Decorative Ring',
  description: 'Tube ring (outer 22 mm, wall 2 mm, height 6 mm) with a star on top.',
}

export function build(): Doc {
  let doc = emptyDoc(meta.title)

  // Tube ring: outer radius 11 mm, wall 2 mm, height 6 mm
  // size [22, 22, 6] → radius 11, height 6
  doc = addShape(doc, {
    kind: 'tube', size: [22, 22, 6],
    params: { wallThickness: 2, sides: 48 },
  }).doc

  // Small star on top
  doc = addShape(doc, {
    kind: 'star', size: [8, 8, 2],
    transform: { position: [0, 0, 6] },
    params: { points: 5, innerRatio: 0.45 },
  }).doc

  // Group together
  const ids = [...doc.rootOrder]
  const result = groupNodes(doc, ids)
  return result.doc
}
