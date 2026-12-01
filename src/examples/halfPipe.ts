import { emptyDoc } from '../model/types'
import { addShape, groupNodes } from '../model/ops'
import type { Doc } from '../model/types'

export const meta = {
  id: 'halfPipe',
  title: 'Skate Half Pipe',
  description: 'U-channel half pipe with side decks and a railing — a classic skate ramp.',
}

export function build(): Doc {
  let doc = emptyDoc(meta.title)

  // ── U-channel: tube rotated 90° about X, hole box cuts top half ──
  // Tube size [60, 60, 60] → radius 30, height 60. After rotate X 90°:
  //   bounding box [60, 60, 60] (unchanged). fitToSize → no rescale.
  // Hole box at z=45, size [62, 202, 30] covers z ∈ [30, 60] → cuts top half.
  // Remaining: bottom half (z 0–30) = U-channel open at top.
  doc = addShape(doc, {
    kind: 'tube', size: [60, 60, 60],
    params: { wallThickness: 2, sides: 32 },
    transform: { position: [0, 0, 0], rotation: [90, 0, 0] },
  }).doc
  doc = addShape(doc, {
    kind: 'box', size: [62, 202, 30],
    transform: { position: [0, 0, 45] },
    hole: true,
  }).doc

  // ── Side decks (flat boxes at the top of the U) ──
  doc = addShape(doc, {
    kind: 'box', size: [8, 180, 4],
    transform: { position: [-34, 0, 30] },
  }).doc
  doc = addShape(doc, {
    kind: 'box', size: [8, 180, 4],
    transform: { position: [34, 0, 30] },
  }).doc

  // ── Railing on left deck: 5 posts + horizontal rail ──
  const postYs = [-70, -35, 0, 35, 70]
  for (const y of postYs) {
    doc = addShape(doc, {
      kind: 'cylinder', size: [4, 4, 30],
      transform: { position: [-38, y, 34] },
    }).doc
  }
  doc = addShape(doc, {
    kind: 'cylinder', size: [4, 160, 4],
    transform: { position: [-38, 0, 49], rotation: [90, 0, 0] },
  }).doc

  // Group everything
  const ids = [...doc.rootOrder]
  const result = groupNodes(doc, ids)
  return result.doc
}
