import { emptyDoc } from '../model/types'
import { addShape, groupNodes } from '../model/ops'
import type { Doc } from '../model/types'

export const meta = {
  id: 'halfPipe',
  title: 'Skate Half Pipe',
  description: 'Solid ramp block with a curved channel, flat decks on both sides and a railing.',
}

// Layout (mm): ramp runs along Y, 120 long. Block 120 wide × 44 tall.
// Channel = cylinder hole r=40 lying along Y, axis at z=44 → 4 mm floor, 20 mm decks each side.
// Railing on the −X deck: 5 posts (Ø3, 16 tall) + a horizontal rail (Ø3) on top.
// Rotation 90° about X maps a shape's local Z (its height) onto world −Y, local Y onto world Z.
export function build(): Doc {
  let doc = emptyDoc(meta.title)
  const L = 120
  const deckZ = 44

  doc = addShape(doc, { kind: 'box', size: [120, L, deckZ], color: '#3a8ee8' }).doc

  doc = addShape(doc, {
    kind: 'cylinder', size: [80, 80, L + 10], params: { sides: 64 },
    transform: { position: [0, (L + 10) / 2, deckZ], rotation: [90, 0, 0] }, // local Y→world Z, so origin z = axis height
    hole: true,
  }).doc

  const postH = 16
  for (const y of [-50, -25, 0, 25, 50]) {
    doc = addShape(doc, {
      kind: 'cylinder', size: [3, 3, postH],
      transform: { position: [-50, y, deckZ] },
    }).doc
  }
  doc = addShape(doc, {
    kind: 'cylinder', size: [3, 3, 103],
    transform: { position: [-50, 51.5, deckZ + postH - 1.5], rotation: [90, 0, 0] },
  }).doc

  const ids = [...doc.rootOrder]
  return groupNodes(doc, ids).doc
}
