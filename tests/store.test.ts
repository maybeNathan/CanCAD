// BoolForge v2 zustand store — history, selection, interactions.
import { describe, it, expect, beforeEach } from 'vitest'
import { useStore, getState } from '../src/model/store'

const EPS = 1e-6

function fresh() {
  // Merge (not replace) so the store's action functions stay intact.
  useStore.setState({
    doc: {
      version: 2,
      name: 'test',
      nodes: {},
      rootOrder: [],
      assets: {},
      settings: { gridStep: 1, rotateStep: 15, snapEnabled: true, workplaneSize: [200, 200] },
    },
    selection: [],
    clipboard: null,
    past: [],
    future: [],
    interacting: false,
    pasteCount: 0,
  })
}

// Tests call fresh() explicitly; no global beforeEach so undo/redo state from
// one test cannot contaminate the next.

describe('addShape / updateNode', () => {
  it('adds, returns id, and selects it', () => {
    fresh()
    const id = getState().addShape({ kind: 'box' })
    expect(id).toMatch(/^n/)
    const s = getState()
    expect(s.selection).toEqual([id])
    expect(s.doc.nodes[id].name).toBe('Box 1')
  })

  it('updateNode pushes one history entry', () => {
    fresh()
    const id = getState().addShape({ kind: 'box' })
    const before = getState().past.length
    getState().updateNode(id, { name: 'renamed' })
    expect(getState().doc.nodes[id].name).toBe('renamed')
    expect(getState().past.length).toBe(before + 1)
    expect(getState().future.length).toBe(0)
  })

  it('updateNodes is a single history step', () => {
    fresh()
    const a = getState().addShape({ kind: 'box' })
    const b = getState().addShape({ kind: 'box' })
    const before = getState().past.length
    getState().updateNodes({ [a]: { name: 'A' }, [b]: { name: 'B' } })
    expect(getState().doc.nodes[a].name).toBe('A')
    expect(getState().doc.nodes[b].name).toBe('B')
    expect(getState().past.length).toBe(before + 1)
  })
})

describe('delete / selection filtering', () => {
  it('deleteSelected removes nodes and filters selection', () => {
    fresh()
    const a = getState().addShape({ kind: 'box' })
    const b = getState().addShape({ kind: 'box' })
    getState().select([a, b])
    getState().deleteSelected()
    expect(getState().doc.nodes[a]).toBeUndefined()
    expect(getState().doc.nodes[b]).toBeUndefined()
    expect(getState().selection).toEqual([])
  })

  it('selection is filtered after delete + undo (restored ids come back)', () => {
    fresh()
    const a = getState().addShape({ kind: 'box' })
    const b = getState().addShape({ kind: 'box' })
    getState().select([a, b])
    getState().deleteSelected()
    expect(getState().selection).toEqual([])
    getState().undo()
    expect(getState().doc.nodes[a]).toBeDefined()
    expect(getState().doc.nodes[b]).toBeDefined()
    expect(getState().selection.sort()).toEqual([a, b].sort())
  })
})

describe('undo / redo', () => {
  it('undoes and redoes doc mutations', () => {
    fresh()
    const id = getState().addShape({ kind: 'box' })
    getState().updateNode(id, { name: 'v2' })
    expect(getState().canUndo()).toBe(true)
    getState().undo()
    expect(getState().doc.nodes[id].name).toBe('Box 1')
    expect(getState().canRedo()).toBe(true)
    getState().redo()
    expect(getState().doc.nodes[id].name).toBe('v2')
    expect(getState().canRedo()).toBe(false)
  })

  it('history is capped at 200', () => {
    fresh()
    for (let i = 0; i < 210; i++) getState().addShape({ kind: 'box' })
    expect(getState().past.length).toBe(200)
  })
})

describe('duplicate / copy / paste', () => {
  it('duplicateSelected copies with offset [0,0,0] and selects them', () => {
    fresh()
    const id = getState().addShape({ kind: 'box' })
    getState().select([id])
    const before = getState().doc.rootOrder.length
    getState().duplicateSelected()
    const s = getState()
    expect(s.doc.rootOrder.length).toBe(before + 1)
    expect(s.selection.length).toBe(1)
    const copyId = s.selection[0]
    expect(copyId).not.toBe(id)
    expect(s.doc.nodes[copyId].transform.position).toEqual([0, 0, 0])
  })

  it('duplicate of a group copies the whole subtree with fresh ids', () => {
    fresh()
    const id = getState().addShape({ kind: 'box' })
    const id2 = getState().addShape({ kind: 'box' })
    getState().select([id, id2])
    getState().group()
    const gid = getState().selection[0]
    const childCount = getState().doc.nodes[gid].children.length
    getState().duplicateSelected()
    const s = getState()
    const copyGid = s.selection[0]
    expect(copyGid).not.toBe(gid)
    expect(s.doc.nodes[copyGid].children.length).toBe(childCount)
    for (const cid of s.doc.nodes[copyGid].children) {
      expect(cid).not.toBe(gid)
      expect(cid.startsWith('g') === false || cid !== gid).toBe(true)
    }
    // all copy child ids are fresh
    const origIds = new Set([...(getState().doc.nodes[gid]?.children ?? [])])
    // (gid still exists in doc; compare against its children)
    const doc = s.doc
    const origGroup = doc.nodes[gid]
    for (const cid of doc.nodes[copyGid].children) {
      expect(origGroup.children).not.toContain(cid)
    }
  })

  it('copy/paste gives new ids with successive [10,10,0] offsets', () => {
    fresh()
    const id = getState().addShape({ kind: 'box' })
    getState().select([id])
    getState().copy()
    expect(getState().clipboard).not.toBeNull()
    getState().paste()
    const first = getState().selection[0]
    expect(first).not.toBe(id)
    expect(getState().doc.nodes[first].transform.position).toEqual([10, 10, 0])
    getState().paste()
    const second = getState().selection[0]
    expect(second).not.toBe(first)
    expect(getState().doc.nodes[second].transform.position).toEqual([20, 20, 0])
  })
})

describe('group / ungroup', () => {
  it('group then ungroup restores world positions exactly', () => {
    fresh()
    const a = getState().addShape({ kind: 'box', transform: { position: [1, 2, 3] } })
    const b = getState().addShape({ kind: 'box', transform: { position: [4, 5, 6] } })
    getState().select([a, b])
    getState().group()
    const gid = getState().selection[0]
    getState().ungroup()
    const s = getState()
    expect(s.doc.nodes[gid]).toBeUndefined()
    expect(s.selection.sort()).toEqual([a, b].sort()) // selects former children
    expect(s.doc.nodes[a].transform.position).toEqual([1, 2, 3])
    expect(s.doc.nodes[b].transform.position).toEqual([4, 5, 6])
    expect(s.doc.nodes[a].parentId).toBe(null)
    expect(s.doc.nodes[b].parentId).toBe(null)
  })

  it('group rotated 90° about Z then ungroup: child ends at gp + [0,10,0] with rotation z = 90', () => {
    fresh()
    // Build the doc directly: one shape, group it, rotate the group.
    const shapeId = getState().addShape({ kind: 'box' })
    getState().select([shapeId])
    getState().group()
    const gid = getState().selection[0]
    // Group position = child position = [0,0,0]; child is relative [0,0,0].
    // Move the child to relative [10,0,0] and rotate the group 90° about Z.
    getState().updateNode(shapeId, { transform: { position: [10, 0, 0] } })
    getState().updateNode(gid, { transform: { position: [5, 7, 2], rotation: [0, 0, 90] } })
    getState().ungroup()
    const s = getState()
    const n = s.doc.nodes[shapeId]
    expect(n.transform.position[0]).toBeCloseTo(5, 6)
    expect(n.transform.position[1]).toBeCloseTo(17, 6)
    expect(n.transform.position[2]).toBeCloseTo(2, 6)
    expect(n.transform.rotation[2]).toBeCloseTo(90, 6)
    expect(Math.abs(n.transform.rotation[0]) + Math.abs(n.transform.rotation[1])).toBeLessThan(EPS)
  })
})

describe('setHole / mirror / align / dropToWorkplane', () => {
  it('setHole toggles hole on selection', () => {
    fresh()
    const a = getState().addShape({ kind: 'box' })
    getState().select([a])
    getState().setHole(true)
    expect(getState().doc.nodes[a].hole).toBe(true)
    getState().setHole(false)
    expect(getState().doc.nodes[a].hole).toBe(false)
  })

  it('mirror toggles params on selection', () => {
    fresh()
    const a = getState().addShape({ kind: 'box' })
    getState().select([a])
    getState().mirror(0)
    expect(getState().doc.nodes[a].params.mirrorX).toBe(true)
    getState().mirror(0)
    expect(getState().doc.nodes[a].params.mirrorX).toBe(false)
  })

  it('align shifts positions per bbox on selection', () => {
    fresh()
    const a = getState().addShape({ kind: 'box' })
    const b = getState().addShape({ kind: 'box' })
    getState().select([a, b])
    getState().align(0, 'min', {
      [a]: { min: [0, 0, 0], max: [10, 10, 10] },
      [b]: { min: [20, 0, 0], max: [30, 10, 10] },
    })
    expect(getState().doc.nodes[a].transform.position[0]).toBeCloseTo(0, 6)
    expect(getState().doc.nodes[b].transform.position[0]).toBeCloseTo(-20, 6)
  })

  it('dropToWorkplane zeroes bbox min z via position shift', () => {
    fresh()
    const a = getState().addShape({ kind: 'box', transform: { position: [0, 0, 5] } })
    getState().select([a])
    getState().dropToWorkplane({ [a]: { min: [0, 0, 5], max: [10, 10, 15] } })
    expect(getState().doc.nodes[a].transform.position[2]).toBeCloseTo(0, 6)
  })
})

describe('interactions', () => {
  it('one interaction = one undo step', () => {
    fresh()
    const id = getState().addShape({ kind: 'box' })
    const pastLen = getState().past.length
    getState().beginInteraction()
    expect(getState().interacting).toBe(true)
    // beginInteraction pushed the pre-interaction snapshot once
    expect(getState().past.length).toBe(pastLen + 1)
    getState().updateNode(id, { name: 'drag1' })
    getState().updateNode(id, { transform: { position: [1, 0, 0] } })
    getState().updateNode(id, { name: 'drag2' })
    // updates during interaction do NOT push; still just the one snapshot
    expect(getState().past.length).toBe(pastLen + 1)
    getState().endInteraction()
    expect(getState().interacting).toBe(false)
    getState().undo()
    expect(getState().doc.nodes[id].name).toBe('Box 1')
    expect(getState().doc.nodes[id].transform.position).toEqual([0, 0, 0])
    // exactly one undo step (the interaction snapshot) was popped
    expect(getState().past.length).toBe(pastLen)
  })

  it('beginInteraction pushes once even if called twice', () => {
    fresh()
    const id = getState().addShape({ kind: 'box' })
    const pastLen = getState().past.length
    getState().beginInteraction()
    getState().beginInteraction()
    expect(getState().past.length).toBe(pastLen + 1)
    getState().endInteraction()
  })
})

describe('selection / load / new / settings', () => {
  it('select / toggleSelect / clearSelection', () => {
    fresh()
    const a = getState().addShape({ kind: 'box' })
    const b = getState().addShape({ kind: 'box' })
    getState().clearSelection()
    expect(getState().selection).toEqual([])
    getState().select([a])
    expect(getState().selection).toEqual([a])
    getState().toggleSelect(b)
    expect(getState().selection).toEqual([a, b])
    getState().toggleSelect(a)
    expect(getState().selection).toEqual([b])
    getState().select(['nope', b]) // filter non-existent
    expect(getState().selection).toEqual([b])
  })

  it('loadDoc resets history and selection', () => {
    fresh()
    getState().addShape({ kind: 'box' })
    const other = {
      version: 2 as const,
      name: 'loaded',
      nodes: {} as Record<string, any>,
      rootOrder: [],
      assets: {},
      settings: { gridStep: 1, rotateStep: 15, snapEnabled: true, workplaneSize: [200, 200] as [number, number] },
    }
    getState().loadDoc(other)
    const s = getState()
    expect(s.doc.name).toBe('loaded')
    expect(s.past).toEqual([])
    expect(s.future).toEqual([])
    expect(s.selection).toEqual([])
  })

  it('newDoc creates an empty doc with history', () => {
    fresh()
    getState().addShape({ kind: 'box' })
    getState().newDoc()
    expect(getState().doc.rootOrder).toEqual([])
    expect(getState().past.length).toBeGreaterThan(0)
    getState().undo()
    expect(getState().doc.rootOrder.length).toBe(1)
  })

  it('setSettings and renameDoc do not push history', () => {
    fresh()
    getState().addShape({ kind: 'box' })
    const pastLen = getState().past.length
    getState().setSettings({ gridStep: 5, snapEnabled: false })
    expect(getState().doc.settings.gridStep).toBe(5)
    expect(getState().doc.settings.snapEnabled).toBe(false)
    getState().renameDoc('My design')
    expect(getState().doc.name).toBe('My design')
    expect(getState().past.length).toBe(pastLen)
  })
})

describe('duplicate and repeat (store flow)', () => {
  const xOf = (id: string) => getState().doc.nodes[id].transform.position[0]
  it('move the copy, Ctrl+D again → evenly spaced array', () => {
    fresh()
    useStore.setState({ lastDuplicate: null } as any)
    const a = getState().addShape({ kind: 'box', size: [10, 10, 10], params: {}, color: '#f00' })
    getState().select([a])
    getState().duplicateSelected()
    const c1 = getState().selection[0]
    // user drags the copy (interaction path) 15 mm in +x
    getState().beginInteraction()
    getState().updateNodes({ [c1]: { transform: { position: [15, 0, 0], rotation: [0, 0, 0] } } as any })
    getState().endInteraction()
    getState().duplicateSelected()
    const c2 = getState().selection[0]
    expect(xOf(c2)).toBeCloseTo(30, 9)
    getState().duplicateSelected()
    const c3 = getState().selection[0]
    expect(xOf(c3)).toBeCloseTo(45, 9)
    expect(getState().doc.rootOrder.length).toBe(4)
  })
  it('an unrelated edit disarms the repeat', () => {
    fresh()
    useStore.setState({ lastDuplicate: null } as any)
    const a = getState().addShape({ kind: 'box', size: [10, 10, 10], params: {}, color: '#f00' })
    getState().select([a])
    getState().duplicateSelected()
    const c1 = getState().selection[0]
    getState().updateNode(c1, { transform: { position: [15, 0, 0], rotation: [0, 0, 0] } } as any)
    getState().updateNode(a, { color: '#0f0' })
    getState().select([c1])
    getState().duplicateSelected()
    expect(xOf(getState().selection[0])).toBeCloseTo(15, 9) // plain duplicate in place
  })
})
