import { emptyDoc } from '../model/types'
import { addShape, groupNodes } from '../model/ops'
import type { Doc } from '../model/types'

export const meta = {
  id: 'keychain',
  title: 'Custom Keychain',
  description: '50×20×3 mm box with 3 mm corner radius, "BOOLFORGE" text, and a 4 mm key ring hole.',
}

export function build(): Doc {
  let doc = emptyDoc(meta.title)

  // Main plate
  doc = addShape(doc, {
    kind: 'box', size: [50, 20, 3],
    params: { radius: 3 },
  }).doc

  // Text on top
  doc = addShape(doc, {
    kind: 'text', size: [34, 7, 1.5], params: { text: 'BOOLFORGE', font: 'helvetiker_bold' },
    transform: { position: [-4, 0, 3] },
  }).doc

  // 4 mm hole near one end (x = 18, y = 0)
  doc = addShape(doc, {
    kind: 'cylinder', size: [4, 4, 6],
    transform: { position: [18, 0, 0] },
    hole: true,
  }).doc

  // Group everything
  const ids = [...doc.rootOrder]
  const result = groupNodes(doc, ids)
  return result.doc
}
