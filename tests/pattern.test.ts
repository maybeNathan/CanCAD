// Linear & circular patterns — pure doc → doc behavior (hermes/pattern).
import { describe, it, expect } from 'vitest'
import { emptyDoc, type Doc, type Vec3 } from '../src/model/types'
import { addShape, groupNodes, patternNodes } from '../src/model/ops'

function mkdoc(position: Vec3 = [0, 0, 0]): { doc: Doc; id: string } {
  const { doc, id } = addShape(emptyDoc('t'), {
    kind: 'box',
    size: [10, 10, 10],
    transform: { position, rotation: [0, 0, 0] },
  })
  return { doc, id }
}

const positions = (doc: Doc) => doc.rootOrder.map((id) => doc.nodes[id].transform.position)
const near = (a: Vec3, b: Vec3, tol = 1e-4) => a.every((v, i) => Math.abs(v - b[i]) <= tol)

describe('patternNodes — linear', () => {
  it('count includes the original; copies step along the axis', () => {
    const { doc, id } = mkdoc([0, 0, 0])
    const { doc: d2, ids } = patternNodes(doc, [id], { mode: 'linear', count: 3, axis: 0, spacing: 10 })
    expect(ids).toHaveLength(2)
    expect(d2.rootOrder).toHaveLength(3)
    expect(positions(d2)).toEqual([[0, 0, 0], [10, 0, 0], [20, 0, 0]])
    // The original is untouched.
    expect(d2.nodes[id].transform.position).toEqual([0, 0, 0])
  })

  it('negative spacing along Y', () => {
    const { doc, id } = mkdoc([0, 0, 0])
    const { doc: d2 } = patternNodes(doc, [id], { mode: 'linear', count: 2, axis: 1, spacing: -5 })
    expect(positions(d2)).toEqual([[0, 0, 0], [0, -5, 0]])
  })

  it('degenerate inputs are a no-op (same doc object back)', () => {
    const { doc, id } = mkdoc()
    expect(patternNodes(doc, [id], { mode: 'linear', count: 1 }).doc).toBe(doc)
    expect(patternNodes(doc, [id], { mode: 'linear', count: 2, spacing: 0 }).doc).toBe(doc)
    expect(patternNodes(doc, [], { mode: 'linear', count: 4 }).doc).toBe(doc)
  })

  it('patterns a group: group copy moved, children keep relative placement', () => {
    const a = addShape(emptyDoc('t'), { kind: 'box', size: [5, 5, 5], transform: { position: [0, 0, 0] } })
    const b = addShape(a.doc, { kind: 'box', size: [5, 5, 5], transform: { position: [10, 0, 0] } })
    const { doc: g, id: gid } = groupNodes(b.doc, [a.id, b.id])
    const { doc: d2, ids } = patternNodes(g, [gid], { mode: 'linear', count: 2, axis: 0, spacing: 30 })
    expect(ids).toHaveLength(1)
    const copy = d2.nodes[ids[0]]
    expect(copy.type).toBe('group')
    // groupNodes put the group at the children's mean x=5 with children at
    // local -5/+5; the pattern moves the GROUP by 30 (children untouched),
    // so world positions become 30 and 40 — no double-shift.
    expect(copy.transform.position).toEqual([35, 0, 0])
    const kids = (copy as { children: string[] }).children.map((cid) => d2.nodes[cid].transform.position)
    expect(kids).toEqual([[-5, 0, 0], [5, 0, 0]])
  })
})

describe('patternNodes — circular', () => {
  it('4 copies over 360° around the origin: quarter turns, orientation follows', () => {
    const { doc, id } = mkdoc([30, 0, 0])
    const { doc: d2, ids } = patternNodes(doc, [id], {
      mode: 'circular', count: 4, angle: 360, center: [0, 0, 0],
    })
    expect(ids).toHaveLength(3)
    const ps = positions(d2)
    expect(ps[0]).toEqual([30, 0, 0])
    expect(near(ps[1], [0, 30, 0])).toBe(true)
    expect(near(ps[2], [-30, 0, 0])).toBe(true)
    expect(near(ps[3], [0, -30, 0])).toBe(true)
    // Rotation Z advances with the step (copies turn to follow the circle).
    // quatToEuler returns angles in (-180, 180], so normalize mod 360.
    const rz = d2.rootOrder.map((rid) => d2.nodes[rid].transform.rotation[2])
    expect(rz.map((r) => ((Math.round(r) % 360) + 360) % 360)).toEqual([0, 90, 180, 270])
  })

  it('partial angle spreads count-1 steps: 3 copies over 90 degrees gives 0/45/90', () => {
    const { doc, id } = mkdoc([20, 0, 0])
    const { doc: d2 } = patternNodes(doc, [id], {
      mode: 'circular', count: 3, angle: 90, center: [0, 0, 0],
    })
    const ps = positions(d2)
    expect(near(ps[1], [20 * Math.SQRT1_2, 20 * Math.SQRT1_2, 0])).toBe(true)
    expect(near(ps[2], [0, 20, 0])).toBe(true)
  })

  it('custom center: 180 degrees around (0,5) maps (10,0) to (-10,10)', () => {
    const { doc, id } = mkdoc([10, 0, 0])
    const { doc: d2 } = patternNodes(doc, [id], {
      mode: 'circular', count: 2, angle: 180, center: [0, 5, 0],
    })
    expect(near(positions(d2)[1], [-10, 10, 0])).toBe(true)
  })

  it('degenerate inputs are a no-op', () => {
    const { doc, id } = mkdoc()
    expect(patternNodes(doc, [id], { mode: 'circular', count: 1 }).doc).toBe(doc)
    expect(patternNodes(doc, [id], { mode: 'circular', count: 4, angle: 0 }).doc).toBe(doc)
  })

  it('pattern output is plain JSON (autosave-safe)', () => {
    const { doc, id } = mkdoc([30, 0, 0])
    const { doc: d2 } = patternNodes(doc, [id], { mode: 'circular', count: 4 })
    expect(JSON.parse(JSON.stringify(d2))).toEqual(d2)
  })
})
