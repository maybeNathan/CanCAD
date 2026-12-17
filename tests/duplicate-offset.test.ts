// duplicateNodes offset semantics: the `offset` must shift the duplicated
// subtree ONCE in world space. Children of a group are positioned RELATIVE to
// the group, and the group copy already received the offset — adding it to the
// children too double-shifts them (pre-existing bug, watch item from the
// 2026-12-15/16 night shift). pasteSubtree already does this correctly
// (offset on roots only).
import { describe, it, expect } from 'vitest'
import { emptyDoc, type Doc, type DocNode, type GroupNode, type ShapeNode, type Vec3 } from '../src/model/types'
import { duplicateNodes } from '../src/model/ops'

function shape(
  id: string,
  kind: string = 'box',
  size: Vec3 = [10, 10, 10],
  opts: { parentId?: string | null; position?: Vec3 } = {},
): ShapeNode {
  return {
    id,
    name: id,
    parentId: opts.parentId ?? null,
    type: 'shape',
    kind: kind as ShapeNode['kind'],
    size,
    params: {},
    transform: { position: opts.position ?? [0, 0, 0], rotation: [0, 0, 0] },
    color: '#e8562a',
    hole: false,
    hidden: false,
    locked: false,
  }
}

function group(id: string, children: string[], position: Vec3): GroupNode {
  return {
    id,
    name: `Group ${id}`,
    parentId: null,
    type: 'group',
    children,
    transform: { position, rotation: [0, 0, 0] },
    color: '#fff',
    hole: false,
    hidden: false,
    locked: false,
  }
}

function docWith(nodes: DocNode[], rootOrder: string[]): Doc {
  const nodesRec: Record<string, DocNode> = {}
  for (const n of nodes) nodesRec[n.id] = n
  return { ...emptyDoc(), nodes: nodesRec, rootOrder }
}

describe('duplicateNodes offset on groups (world-space single shift)', () => {
  it('group children keep their relative positions when the group is duplicated with an offset', () => {
    const g = group('g', ['c1', 'c2'], [5, 5, 0])
    const doc = docWith(
      [g, shape('c1', 'box', [5, 5, 5], { parentId: 'g', position: [1, 2, 3] }), shape('c2', 'box', [5, 5, 5], { parentId: 'g', position: [4, 0, 1] })],
      ['g'],
    )
    const { doc: d, ids: map } = duplicateNodes(doc, ['g'], [10, 0, 0])
    const gCopy = d.nodes[map['g']] as GroupNode
    // The group copy itself moves by the offset.
    expect(gCopy.transform.position).toEqual([15, 5, 0])
    // Children are RELATIVE to the group: their positions must be unchanged,
    // otherwise world position double-shifts (group +offset, child +offset).
    const c1 = d.nodes[map['c1']]
    const c2 = d.nodes[map['c2']]
    expect(c1.parentId).toBe(map['g'])
    expect(c2.parentId).toBe(map['g'])
    expect(c1.transform.position).toEqual([1, 2, 3])
    expect(c2.transform.position).toEqual([4, 0, 1])
  })

  it('deeply nested groups: offset applies only at the duplicated root', () => {
    // outer > inner > leaf, all with nonzero relative positions
    const outer = group('outer', ['inner'], [0, 0, 0])
    const inner = group('inner', ['leaf'], [2, 2, 0])
    inner.parentId = 'outer'
    const doc = docWith(
      [outer, inner, shape('leaf', 'box', [2, 2, 2], { parentId: 'inner', position: [1, 1, 1] })],
      ['outer'],
    )
    const { doc: d, ids: map } = duplicateNodes(doc, ['outer'], [7, 0, 0])
    expect((d.nodes[map['outer']] as GroupNode).transform.position).toEqual([7, 0, 0])
    expect((d.nodes[map['inner']] as GroupNode).transform.position).toEqual([2, 2, 0])
    expect(d.nodes[map['leaf']].transform.position).toEqual([1, 1, 1])
  })

  it('single top-level node still shifts by the offset (unchanged behavior)', () => {
    const doc = docWith([shape('a', 'box', [10, 10, 10], { position: [3, 4, 5] })], ['a'])
    const { doc: d, ids: map } = duplicateNodes(doc, ['a'], [10, 0, 0])
    expect(d.nodes[map['a']].transform.position).toEqual([13, 4, 5])
  })

  it('child of a group duplicated directly shifts that child by the offset', () => {
    // Here the child is a top-level duplicate target: its position is relative
    // to its (unchanged) parent group, so adding the offset IS the world shift.
    const g = group('g', ['c1'], [0, 0, 0])
    const doc = docWith([g, shape('c1', 'box', [5, 5, 5], { parentId: 'g', position: [1, 2, 3] })], ['g'])
    const { doc: d, ids: map } = duplicateNodes(doc, ['c1'], [0, 5, 0])
    const copy = d.nodes[map['c1']]
    expect(copy.parentId).toBe('g')
    expect(copy.transform.position).toEqual([1, 7, 3])
  })

  it('zero offset is a pure structural copy (unchanged behavior)', () => {
    const g = group('g', ['c1'], [5, 5, 0])
    const doc = docWith([g, shape('c1', 'box', [5, 5, 5], { parentId: 'g', position: [1, 2, 3] })], ['g'])
    const { doc: d, ids: map } = duplicateNodes(doc, ['g'])
    expect(d.nodes[map['g']].transform.position).toEqual([5, 5, 0])
    expect(d.nodes[map['c1']].transform.position).toEqual([1, 2, 3])
  })
})
