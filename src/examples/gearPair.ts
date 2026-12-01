import { emptyDoc } from '../model/types'
import { addShape } from '../model/ops'
import type { Doc } from '../model/types'

export const meta = {
  id: 'gearPair',
  title: 'Gear Pair',
  description: 'Two spur gears (12 and 24 teeth) with 5 mm bores, placed meshing side by side.',
}

export function build(): Doc {
  let doc = emptyDoc(meta.title)

  // 12-tooth gear (module 3 → outer radius 19.8 mm), sitting on workplane
  doc = addShape(doc, {
    kind: 'gear', size: [39.6, 39.6, 6],
    params: { teeth: 12, toothDepth: 0.18, bore: 5 / 39.6 },
    transform: { position: [-19.8, 0, 0] },
  }).doc

  // 24-tooth gear (module 3 → outer radius 39 mm), sitting on workplane
  doc = addShape(doc, {
    kind: 'gear', size: [78, 78, 6],
    params: { teeth: 24, toothDepth: 0.18, bore: 5 / 78 },
    transform: { position: [39, 0, 0] },
  }).doc

  return doc
}
