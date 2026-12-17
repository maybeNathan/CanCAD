// CanCAD v2 model ops — pure doc → doc behavior.
import { describe, it, expect } from 'vitest'
import { emptyDoc, type Doc, type DocNode, type GroupNode, type ShapeNode, type Vec3 } from '../src/model/types'
import {
  alignNodes,
  addShape,
  collectSubtree,
  deleteNodes,
  dropToWorkplane,
  duplicateNodes,
  getChildren,
  groupNodes,
  mirrorNodes,
  pasteSubtree,
  repeatDuplicate,
  scaleNodes,
  setHole,
  ungroupNode,
  updateNode,
} from '../src/model/ops'

// ---------- helpers ----------

function shape(
  id: string,
  kind: string = 'box',
  size: Vec3 = [10, 10, 10],
  opts: Partial<{
    parentId: string | null
    position: Vec3
    rotation: Vec3
    hole: boolean
    params: Record<string, any>
    color: string
    name: string
  }> = {},
): ShapeNode {
  return {
    id,
    name: opts.name ?? id,
    parentId: opts.parentId ?? null,
    type: 'shape',
    kind: kind as ShapeNode['kind'],
    size,
    params: opts.params ?? {},
    transform: {
      position: opts.position ?? [0, 0, 0],
      rotation: opts.rotation ?? [0, 0, 0],
    },
    color: opts.color ?? '#e8562a',
    hole: opts.hole ?? false,
    hidden: false,
    locked: false,
  }
}

function docWith(nodes: DocNode[], rootOrder: string[]): Doc {
  const nodesRec: Record<string, DocNode> = {}
  for (const n of nodes) nodesRec[n.id] = n
  return {
    version: 2,
    name: 'test',
    nodes: nodesRec,
    rootOrder,
    assets: {},
    settings: { gridStep: 1, rotateStep: 15, snapEnabled: true, workplaneSize: [200, 200] },
  }
}

describe('addShape', () => {
  it('appends a top-level node with running-number name', () => {
    const doc = emptyDoc()
    const { doc: d1, id: i1 } = addShape(doc, { kind: 'box' })
    expect(d1.nodes[i1]).toBeDefined()
    expect(d1.nodes[i1].name).toBe('Box 1')
    expect(d1.rootOrder).toEqual([i1])
    expect(d1.nodes[i1].transform.position).toEqual([0, 0, 0])
    expect(d1.nodes[i1].transform.rotation).toEqual([0, 0, 0])
    expect(d1.nodes[i1].hole).toBe(false)
    expect(d1.nodes[i1].hidden).toBe(false)
    expect(d1.nodes[i1].locked).toBe(false)
    expect(d1.nodes[i1].size).toEqual([15, 15, 10])

    const { doc: d2, id: i2 } = addShape(d1, { kind: 'box' })
    expect(d2.nodes[i2].name).toBe('Box 2')
    expect(d2.rootOrder).toEqual([i1, i2])
  })

  it('does not mutate the input doc', () => {
    const doc = emptyDoc()
    const before = JSON.stringify(doc)
    addShape(doc, { kind: 'box' })
    expect(JSON.stringify(doc)).toBe(before)
  })

  it('applies custom init fields', () => {
    const { doc: d, id } = addShape(emptyDoc(), {
      kind: 'cylinder',
      size: [4, 4, 8],
      color: '#123456',
      name: 'my cyl',
      params: { mirrorX: true },
      transform: { position: [1, 2, 3], rotation: [0, 0, 45] },
      hole: true,
    })
    const n = d.nodes[id]
    expect(n.name).toBe('my cyl')
    expect(n.size).toEqual([4, 4, 8])
    expect(n.color).toBe('#123456')
    expect(n.params).toEqual({ mirrorX: true })
    expect(n.transform.position).toEqual([1, 2, 3])
    expect(n.transform.rotation).toEqual([0, 0, 45])
    expect(n.hole).toBe(true)
  })
})

describe('updateNode', () => {
  it('merges shallow fields', () => {
    const doc = docWith([shape('a')], ['a'])
    const d = updateNode(doc, 'a', { name: 'renamed', hole: true, color: '#000000' })
    expect(d.nodes['a'].name).toBe('renamed')
    expect(d.nodes['a'].hole).toBe(true)
    expect(d.nodes['a'].color).toBe('#000000')
    expect(d.nodes['a'].size).toEqual([10, 10, 10]) // untouched
  })

  it('accepts a partial transform patch', () => {
    const doc = docWith([shape('a', 'box', [10, 10, 10], { position: [1, 2, 3], rotation: [10, 20, 30] })], ['a'])
    const d = updateNode(doc, 'a', { transform: { position: [9, 9, 9] } })
    expect(d.nodes['a'].transform.position).toEqual([9, 9, 9])
    expect(d.nodes['a'].transform.rotation).toEqual([10, 20, 30])
  })

  it('replaces transform as a whole when given in full', () => {
    const doc = docWith([shape('a', 'box', [10, 10, 10], { position: [1, 2, 3], rotation: [10, 20, 30] })], ['a'])
    const d = updateNode(doc, 'a', { transform: { position: [0, 0, 0], rotation: [0, 0, 0] } })
    expect(d.nodes['a'].transform).toEqual({ position: [0, 0, 0], rotation: [0, 0, 0] })
  })
})

describe('deleteNodes', () => {
  it('deletes nodes and all descendants', () => {
    const g: GroupNode = {
      id: 'g',
      name: 'Group 1',
      parentId: null,
      type: 'group',
      children: ['c1', 'c2'],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#fff',
      hole: false,
      hidden: false,
      locked: false,
    }
    const doc = docWith(
      [g, shape('c1', 'box', [5, 5, 5], { parentId: 'g' }), shape('c2', 'box', [5, 5, 5], { parentId: 'g' }), shape('a')],
      ['g', 'a'],
    )
    const d = deleteNodes(doc, ['g'])
    expect(d.nodes['g']).toBeUndefined()
    expect(d.nodes['c1']).toBeUndefined()
    expect(d.nodes['c2']).toBeUndefined()
    expect(d.nodes['a']).toBeDefined()
    expect(d.rootOrder).toEqual(['a'])
  })

  it('removes children ids from parents', () => {
    const g: GroupNode = {
      id: 'g',
      name: 'Group 1',
      parentId: null,
      type: 'group',
      children: ['c1', 'c2'],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#fff',
      hole: false,
      hidden: false,
      locked: false,
    }
    const doc = docWith([g, shape('c1', 'box', [5, 5, 5], { parentId: 'g' }), shape('c2', 'box', [5, 5, 5], { parentId: 'g' })], ['g'])
    const d = deleteNodes(doc, ['c1'])
    expect(d.nodes['g'].children).toEqual(['c2'])
    expect(d.nodes['c1']).toBeUndefined()
  })
})

describe('duplicateNodes', () => {
  it('duplicates a group with fresh ids for the whole subtree', () => {
    const g: GroupNode = {
      id: 'g',
      name: 'Group 1',
      parentId: null,
      type: 'group',
      children: ['c1'],
      transform: { position: [5, 5, 0], rotation: [0, 0, 0] },
      color: '#fff',
      hole: false,
      hidden: false,
      locked: false,
    }
    const doc = docWith([g, shape('c1', 'box', [5, 5, 5], { parentId: 'g', position: [1, 2, 3] })], ['g'])
    const { doc: d, ids: map } = duplicateNodes(doc, ['g'], [10, 0, 0])
    const gCopyId = map['g']
    const cCopyId = map['c1']
    expect(gCopyId).toBeDefined()
    expect(cCopyId).toBeDefined()
    expect(gCopyId).not.toBe('g')
    expect(cCopyId).not.toBe('c1')
    const gCopy = d.nodes[gCopyId]
    expect(gCopy.type).toBe('group')
    expect((gCopy as GroupNode).children).toEqual([cCopyId])
    const cCopy = d.nodes[cCopyId]
    expect(cCopy.parentId).toBe(gCopyId)
    // Children are positioned RELATIVE to the group, and the group copy already
    // carries the offset — child positions stay unchanged (world single-shift).
    expect(cCopy.transform.position).toEqual([1, 2, 3])
    expect(gCopy.transform.position).toEqual([15, 5, 0])
    // original untouched
    expect(doc.nodes['g'].children).toEqual(['c1'])
    expect(doc.nodes['c1'].transform.position).toEqual([1, 2, 3])
    // inserted in root order after the original (appended)
    expect(d.rootOrder).toEqual(['g', gCopyId])
  })

  it('default offset is zero', () => {
    const doc = docWith([shape('a', 'box', [10, 10, 10], { position: [3, 4, 5] })], ['a'])
    const { doc: d, ids: map } = duplicateNodes(doc, ['a'])
    expect(d.nodes[map['a']].transform.position).toEqual([3, 4, 5])
  })
})

describe('groupNodes / ungroupNode', () => {
  it('throws when ids have different parents', () => {
    const doc = docWith([shape('a'), shape('b', 'box', [5, 5, 5], { parentId: 'x' })], ['a', 'b'])
    expect(() => groupNodes(doc, ['a', 'b'])).toThrow()
  })

  it('group origin is mean(x,y) + min(z); children become relative', () => {
    const doc = docWith(
      [
        shape('a', 'box', [10, 10, 10], { position: [0, 0, 0], color: '#111111' }),
        shape('b', 'box', [10, 10, 10], { position: [20, 0, 10] }),
      ],
      ['a', 'b'],
    )
    const { doc: d, id: gid } = groupNodes(doc, ['a', 'b'])
    const g = d.nodes[gid]
    expect(g.type).toBe('group')
    expect((g as GroupNode).children.sort()).toEqual(['a', 'b'])
    expect(g.transform.position).toEqual([10, 0, 0])
    expect(g.transform.rotation).toEqual([0, 0, 0])
    expect(g.hole).toBe(false)
    expect(g.color).toBe('#111111') // color of first child
    expect(d.nodes['a'].parentId).toBe(gid)
    expect(d.nodes['b'].parentId).toBe(gid)
    expect(d.nodes['a'].transform.position).toEqual([-10, 0, 0])
    expect(d.nodes['b'].transform.position).toEqual([10, 0, 10])
    // group takes the slot of the first child; the other child went inside
    expect(d.rootOrder).toEqual([gid])
    expect(getChildren(d, gid).sort()).toEqual(['a', 'b'])
    expect(getChildren(d, null)).toEqual([gid])
    // name is 'Group N'
    expect(g.name).toMatch(/^Group \d+$/)
  })

  it('group then ungroup restores world positions exactly', () => {
    const positions: Record<string, Vec3> = { a: [1, 2, 3], b: [4, 5, 6], c: [-2, 8, 0] }
    const nodes = Object.entries(positions).map(([id, p]) =>
      shape(id, 'box', [10, 10, 10], { position: p }),
    )
    const doc = docWith(nodes, Object.keys(positions))
    const { doc: dGrouped, id: gid } = groupNodes(doc, Object.keys(positions))
    const dUngrouped = ungroupNode(dGrouped, gid)
    for (const [id, p] of Object.entries(positions)) {
      expect(dUngrouped.nodes[id].transform.position).toEqual(p)
      expect(dUngrouped.nodes[id].parentId).toBe(null)
    }
    expect(dUngrouped.nodes[gid]).toBeUndefined()
    expect(dUngrouped.rootOrder.sort()).toEqual(Object.keys(positions).sort())
  })

  it('ungroup bakes group rotation: 90° Z, child at rel [10,0,0] → world gp + [0,10,0]', () => {
    // Build a group with rotation 90 about Z and position [5, 7, 2].
    const g: GroupNode = {
      id: 'g',
      name: 'Group 1',
      parentId: null,
      type: 'group',
      children: ['c'],
      transform: { position: [5, 7, 2], rotation: [0, 0, 90] },
      color: '#fff',
      hole: false,
      hidden: false,
      locked: false,
    }
    const doc = docWith([g, shape('c', 'box', [2, 2, 2], { parentId: 'g', position: [10, 0, 0] })], ['g'])
    const d = ungroupNode(doc, 'g')
    expect(d.nodes['g']).toBeUndefined()
    const c = d.nodes['c']
    expect(c.transform.position[0]).toBeCloseTo(5, 6)
    expect(c.transform.position[1]).toBeCloseTo(17, 6) // 7 + 10
    expect(c.transform.position[2]).toBeCloseTo(2, 6)
    expect(c.transform.rotation[2]).toBeCloseTo(90, 6)
    expect(c.transform.rotation[0]).toBeCloseTo(0, 6)
    expect(c.transform.rotation[1]).toBeCloseTo(0, 6)
    expect(c.parentId).toBe(null)
    expect(d.rootOrder).toEqual(['c'])
  })

  it('ungroup inside a parent group splices children at the group slot', () => {
    const outer: GroupNode = {
      id: 'outer',
      name: 'Outer',
      parentId: null,
      type: 'group',
      children: ['inner', 's1'],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#fff',
      hole: false,
      hidden: false,
      locked: false,
    }
    const inner: GroupNode = {
      id: 'inner',
      name: 'Inner',
      parentId: 'outer',
      type: 'group',
      children: ['c1'],
      transform: { position: [1, 1, 1], rotation: [0, 0, 0] },
      color: '#fff',
      hole: false,
      hidden: false,
      locked: false,
    }
    const doc = docWith(
      [outer, inner, shape('c1', 'box', [2, 2, 2], { parentId: 'inner', position: [1, 0, 0] }), shape('s1', 'box', [2, 2, 2], { parentId: 'outer', position: [9, 9, 9] })],
      ['outer'],
    )
    const d = ungroupNode(doc, 'inner')
    expect(d.nodes['inner']).toBeUndefined()
    expect((d.nodes['outer'] as GroupNode).children).toEqual(['c1', 's1'])
    expect(d.nodes['c1'].parentId).toBe('outer')
    expect(d.nodes['c1'].transform.position).toEqual([2, 1, 1]) // 1+1, 1+0, 1+0
  })
})

describe('setHole', () => {
  it('toggles hole on selected nodes', () => {
    const doc = docWith([shape('a'), shape('b')], ['a', 'b'])
    const d = setHole(doc, ['a', 'b'], true)
    expect(d.nodes['a'].hole).toBe(true)
    expect(d.nodes['b'].hole).toBe(true)
    const d2 = setHole(d, ['a'], false)
    expect(d2.nodes['a'].hole).toBe(false)
    expect(d2.nodes['b'].hole).toBe(true)
  })
})

describe('mirrorNodes', () => {
  it('toggles mirror params on shapes', () => {
    const doc = docWith([shape('a', 'box', [10, 10, 10], { params: { mirrorX: false } })], ['a'])
    const d = mirrorNodes(doc, ['a'], 0)
    expect(d.nodes['a'].params.mirrorX).toBe(true)
    const d2 = mirrorNodes(d, ['a'], 0)
    expect(d2.nodes['a'].params.mirrorX).toBe(false)
    const d3 = mirrorNodes(doc, ['a'], 1)
    expect(d3.nodes['a'].params.mirrorY).toBe(true)
  })

  it('for groups: mirrors children recursively and negates direct child positions on axis', () => {
    const g: GroupNode = {
      id: 'g',
      name: 'G',
      parentId: null,
      type: 'group',
      children: ['c'],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#fff',
      hole: false,
      hidden: false,
      locked: false,
    }
    const doc = docWith([g, shape('c', 'box', [2, 2, 2], { parentId: 'g', position: [3, 4, 5], params: { mirrorZ: true } })], ['g'])
    const d = mirrorNodes(doc, ['g'], 0)
    expect(d.nodes['c'].transform.position).toEqual([-3, 4, 5])
    expect(d.nodes['c'].params.mirrorX).toBe(true)
    // mirrorZ is untouched by an X-axis mirror
    expect(d.nodes['c'].params.mirrorZ).toBe(true)
  })
})

describe('alignNodes', () => {
  const bboxes = {
    a: { min: [0, 0, 0], max: [10, 10, 10] },
    b: { min: [20, 0, 0], max: [30, 10, 10] },
  }
  const doc = docWith([shape('a'), shape('b')], ['a', 'b'])

  it('aligns to combined min on x', () => {
    const d = alignNodes(doc, ['a', 'b'], 0, 'min', bboxes)
    expect(d.nodes['a'].transform.position[0]).toBeCloseTo(0, 6)
    expect(d.nodes['b'].transform.position[0]).toBeCloseTo(-20, 6)
  })

  it('aligns to combined center on x', () => {
    const docPos = docWith(
      [shape('a', 'box', [10, 10, 10], { position: [0, 0, 0] }), shape('b', 'box', [10, 10, 10], { position: [0, 0, 0] })],
      ['a', 'b'],
    )
    const d = alignNodes(docPos, ['a', 'b'], 0, 'center', bboxes)
    expect(d.nodes['a'].transform.position[0]).toBeCloseTo(10, 6) // center 5 → 15: shift +10
    expect(d.nodes['b'].transform.position[0]).toBeCloseTo(-10, 6) // center 25 → 15: shift -10
  })

  it('aligns to combined max on x', () => {
    const docPos = docWith(
      [shape('a', 'box', [10, 10, 10], { position: [0, 0, 0] }), shape('b', 'box', [10, 10, 10], { position: [0, 0, 0] })],
      ['a', 'b'],
    )
    const d = alignNodes(docPos, ['a', 'b'], 0, 'max', bboxes)
    expect(d.nodes['a'].transform.position[0]).toBeCloseTo(20, 6) // max 10 → 30: shift +20
    expect(d.nodes['b'].transform.position[0]).toBeCloseTo(0, 6) // max 30 → 30: shift 0
  })

  it('aligns on y and z', () => {
    const docPos = docWith(
      [shape('a', 'box', [10, 10, 10], { position: [0, 0, 0] }), shape('b', 'box', [10, 10, 10], { position: [0, 0, 0] })],
      ['a', 'b'],
    )
    const bb = { a: { min: [0, 0, 0], max: [10, 10, 10] }, b: { min: [0, 20, 40], max: [10, 30, 50] } }
    const d = alignNodes(docPos, ['a', 'b'], 1, 'min', bb)
    expect(d.nodes['a'].transform.position[1]).toBeCloseTo(0, 6)
    expect(d.nodes['b'].transform.position[1]).toBeCloseTo(-20, 6)
    const d2 = alignNodes(docPos, ['a', 'b'], 2, 'max', bb)
    expect(d2.nodes['a'].transform.position[2]).toBeCloseTo(40, 6)
    expect(d2.nodes['b'].transform.position[2]).toBeCloseTo(0, 6)
  })
})

describe('dropToWorkplane', () => {
  it('shifts each node in z so bbox min z = 0', () => {
    // Node positions match the bbox offsets: a is lifted by +5, b sunk by -3.
    const doc = docWith(
      [shape('a', 'box', [10, 10, 10], { position: [0, 0, 5] }), shape('b', 'box', [10, 10, 10], { position: [0, 0, -3] })],
      ['a', 'b'],
    )
    const bboxes = {
      a: { min: [0, 0, 5], max: [10, 10, 15] },
      b: { min: [0, 0, -3], max: [10, 10, 7] },
    }
    const d = dropToWorkplane(doc, ['a', 'b'], bboxes)
    expect(d.nodes['a'].transform.position[2]).toBeCloseTo(0, 6) // 5 - 5
    expect(d.nodes['b'].transform.position[2]).toBeCloseTo(0, 6) // -3 - (-3)
  })
})

describe('collectSubtree / pasteSubtree', () => {
  it('copies subtrees and paste gives fresh ids at top level with offset', () => {
    const g: GroupNode = {
      id: 'g',
      name: 'G',
      parentId: null,
      type: 'group',
      children: ['c'],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#fff',
      hole: false,
      hidden: false,
      locked: false,
    }
    const doc = docWith([g, shape('c', 'box', [2, 2, 2], { parentId: 'g', position: [1, 1, 1] })], ['g'])
    const clip = collectSubtree(doc, ['g'])
    expect(Object.keys(clip.nodes).sort()).toEqual(['c', 'g'])
    expect(clip.roots).toEqual(['g'])

    const { doc: d, ids } = pasteSubtree(doc, clip, [10, 10, 0])
    expect(ids.length).toBe(1)
    const newG = ids[0]
    expect(newG).not.toBe('g')
    const newC = (d.nodes[newG] as GroupNode).children[0]
    expect(newC).not.toBe('c')
    expect(d.nodes[newG].parentId).toBe(null)
    expect(d.nodes[newC].parentId).toBe(newG)
    expect(d.nodes[newG].transform.position).toEqual([10, 10, 0])
    expect(d.rootOrder).toContain(newG)
    // original intact
    expect(doc.nodes['g'].children).toEqual(['c'])
  })

  it('paste works on shapes too', () => {
    const doc = docWith([shape('a', 'box', [5, 5, 5], { position: [1, 2, 3] })], ['a'])
    const clip = collectSubtree(doc, ['a'])
    const { doc: d, ids } = pasteSubtree(doc, clip, [5, 0, 0])
    expect(ids.length).toBe(1)
    expect(ids[0]).not.toBe('a')
    expect(d.nodes[ids[0]].transform.position).toEqual([6, 2, 3])
    expect(d.rootOrder).toEqual(['a', ids[0]])
  })

  it('collectSubtree gathers mesh assets; pasteSubtree merges them into target doc', () => {
    const meshNode: ShapeNode = {
      id: 'm', name: 'Mesh', parentId: null, type: 'shape', kind: 'mesh',
      size: [20, 20, 20],
      params: { assetId: 'asset1' },
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#e8562a', hole: false, hidden: false, locked: false,
    }
    const doc: Doc = {
      version: 2, name: 'test',
      nodes: { m: meshNode },
      rootOrder: ['m'],
      assets: { asset1: { name: 'myMesh', positions: [0, 0, 0, 1, 0, 0], indices: [0, 1, 2] } },
      settings: { gridStep: 1, rotateStep: 15, snapEnabled: true, workplaneSize: [200, 200] },
    }
    const clip = collectSubtree(doc, ['m'])
    expect(clip.assets).toHaveProperty('asset1')
    expect(clip.assets.asset1.name).toBe('myMesh')

    // Paste into a doc that already has an asset with the same id (should keep existing).
    const target: Doc = {
      version: 2, name: 'target',
      nodes: {}, rootOrder: [],
      assets: { asset1: { name: 'existing', positions: [1], indices: [0] } },
      settings: { gridStep: 1, rotateStep: 15, snapEnabled: true, workplaneSize: [200, 200] },
    }
    const { doc: d } = pasteSubtree(target, clip, [0, 0, 0])
    // Existing asset should be preserved (prefers target).
    expect(d.assets.asset1.name).toBe('existing')
  })
})

describe('getChildren', () => {
  it('returns rootOrder for null and children list for groups', () => {
    const g: GroupNode = {
      id: 'g',
      name: 'G',
      parentId: null,
      type: 'group',
      children: ['c1', 'c2'],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#fff',
      hole: false,
      hidden: false,
      locked: false,
    }
    const doc = docWith([g, shape('c1', 'box', [2, 2, 2], { parentId: 'g' }), shape('c2', 'box', [2, 2, 2], { parentId: 'g' })], ['g'])
    expect(getChildren(doc, null)).toEqual(['g'])
    expect(getChildren(doc, 'g')).toEqual(['c1', 'c2'])
    expect(getChildren(doc, 'c1')).toEqual([])
  })
})

// ── repeatDuplicate ─────────────────────────────────────────────────────────

describe('repeatDuplicate', () => {
  it('computes delta from source→copy and applies to new copies', () => {
    const doc = docWith([shape('a', 'box', [5, 5, 5], { position: [0, 0, 0] })], ['a'])
    // Simulate: source at [0,0,0], copy at [10,0,0]
    const copy = shape('a_copy', 'box', [5, 5, 5], { position: [10, 0, 0] })
    const d1 = docWith([doc.nodes['a'], copy], ['a', 'a_copy'])
    const { doc: d2, ids: map } = repeatDuplicate(d1, ['a'], ['a_copy'])
    // New copy should be at [20, 0, 0] (same delta applied again)
    expect(d2.nodes[map['a']].transform.position).toEqual([20, 0, 0])
    // Originals untouched
    expect(d1.nodes['a'].transform.position).toEqual([0, 0, 0])
    expect(d1.nodes['a_copy'].transform.position).toEqual([10, 0, 0])
  })

  it('handles rotation deltas', () => {
    const doc = docWith([shape('a', 'box', [5, 5, 5], { position: [0, 0, 0], rotation: [0, 0, 0] })], ['a'])
    const copy = shape('a_copy', 'box', [5, 5, 5], { position: [10, 0, 0], rotation: [0, 0, 45] })
    const d1 = docWith([doc.nodes['a'], copy], ['a', 'a_copy'])
    const { doc: d2, ids: map } = repeatDuplicate(d1, ['a'], ['a_copy'])
    const newCopy = d2.nodes[map['a']]
    expect(newCopy.transform.position).toEqual([20, 0, 0])
    expect(newCopy.transform.rotation).toEqual([0, 0, 90]) // 45 + 45
  })

  it('works with multiple nodes', () => {
    const a = shape('a', 'box', [5, 5, 5], { position: [0, 0, 0] })
    const b = shape('b', 'box', [3, 3, 3], { position: [5, 0, 0] })
    const doc = docWith([a, b], ['a', 'b'])
    const aCopy = shape('a_c', 'box', [5, 5, 5], { position: [10, 0, 0] })
    const bCopy = shape('b_c', 'box', [3, 3, 3], { position: [15, 0, 0] })
    const d1 = docWith([a, b, aCopy, bCopy], ['a', 'b', 'a_c', 'b_c'])
    const { doc: d2, ids: map } = repeatDuplicate(d1, ['a', 'b'], ['a_c', 'b_c'])
    expect(d2.nodes[map['a']].transform.position).toEqual([20, 0, 0])
    expect(d2.nodes[map['b']].transform.position).toEqual([25, 0, 0])
  })
})

// ── scaleNodes ────────────────────────────────────────────────────────────────

describe('scaleNodes', () => {
  it('scales position about pivot for a shape', () => {
    const doc = docWith([shape('a', 'box', [10, 10, 10], { position: [10, 0, 0] })], ['a'])
    const d = scaleNodes(doc, ['a'], [2, 2, 2], [0, 0, 0])
    // p' = pivot + (p - pivot) * factor = [0] + ([10,0,0] - [0]) * 2 = [20, 0, 0]
    expect(d.nodes['a'].transform.position).toEqual([20, 0, 0])
  })

  it('scales size by geometric mean of factors', () => {
    const doc = docWith([shape('a', 'box', [10, 10, 10], { position: [0, 0, 0] })], ['a'])
    const d = scaleNodes(doc, ['a'], [2, 2, 2], [0, 0, 0])
    // geometric mean of [2,2,2] = 2
    expect(d.nodes['a'].size).toEqual([20, 20, 20])
  })

  it('scales about an arbitrary pivot', () => {
    const doc = docWith([shape('a', 'box', [10, 10, 10], { position: [10, 10, 10] })], ['a'])
    const d = scaleNodes(doc, ['a'], [2, 2, 2], [5, 5, 5])
    // p' = [5] + ([10,10,10] - [5]) * 2 = [5] + [10,10,10] = [15,15,15]
    expect(d.nodes['a'].transform.position).toEqual([15, 15, 15])
  })

  it('scales group children in group-local frame', () => {
    const g: GroupNode = {
      id: 'g',
      name: 'G',
      parentId: null,
      type: 'group',
      children: ['c'],
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      color: '#fff',
      hole: false,
      hidden: false,
      locked: false,
    }
    const doc = docWith([g, shape('c', 'box', [2, 2, 2], { parentId: 'g', position: [10, 0, 0] })], ['g'])
    const d = scaleNodes(doc, ['g'], [2, 2, 2], [0, 0, 0])
    // Child position in group frame: [10,0,0] * 2 = [20, 0, 0]
    expect(d.nodes['c'].transform.position).toEqual([20, 0, 0])
    // Child size scaled by geometric mean = 2
    expect(d.nodes['c'].size).toEqual([4, 4, 4])
  })
})
