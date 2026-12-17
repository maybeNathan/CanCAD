// CanCAD — named version history (roadmap §6).
// Tests written FIRST against src/io/versionHistory.ts (module does not exist yet —
// red expected as module-not-found).
import { describe, it, expect } from 'vitest'
import {
  listVersions,
  snapshotVersion,
  snapshotCurrent,
  loadVersion,
  deleteVersion,
  deleteAllVersions,
  deleteDesignWithVersions,
  VERSION_CAP,
} from '../src/io/versionHistory'
import { saveDesign, loadDesign, listDesigns } from '../src/io/autosave'
import { emptyDoc } from '../src/model/types'
import { serializeDoc } from '../src/io/project'
import type { Doc, ShapeNode, Vec3 } from '../src/model/types'

function makeFakeStorage() {
  const data: Record<string, string> = {}
  return {
    _data: data,
    getItem(key: string): string | null {
      return data[key] ?? null
    },
    setItem(key: string, value: string): void {
      data[key] = value
    },
    removeItem(key: string): void {
      delete data[key]
    },
  }
}

function makeBoxDoc(name = 'test-box', size: Vec3 = [20, 20, 20]): Doc {
  const doc = emptyDoc(name)
  const id = 'box_0'
  const node: ShapeNode = {
    id,
    name: 'Box',
    type: 'shape',
    kind: 'box',
    parentId: null,
    transform: {
      position: [0, 0, 0] as Vec3,
      rotation: [0, 0, 0] as Vec3,
    },
    color: '#e8562a',
    hole: false,
    hidden: false,
    locked: false,
    size,
    params: {},
  }
  doc.nodes[id] = node
  doc.rootOrder = [id]
  return doc
}

describe('snapshotVersion + listVersions', () => {
  it('stores a snapshot and lists it with name, createdAt and byte size', async () => {
    const storage = makeFakeStorage()
    const doc = makeBoxDoc()
    const meta = await snapshotVersion('design-x', doc, 'first milestone', storage)
    expect(meta.name).toBe('first milestone')
    expect(meta.id).toBeTruthy()
    expect(Number.isNaN(Date.parse(meta.createdAt))).toBe(false)
    expect(meta.bytes).toBeGreaterThan(0)

    const list = await listVersions('design-x', storage)
    expect(list).toHaveLength(1)
    expect(list[0].name).toBe('first milestone')
    expect(list[0].bytes).toBe(meta.bytes)
  })

  it('lists newest first', async () => {
    const storage = makeFakeStorage()
    await snapshotVersion('design-x', makeBoxDoc(), 'old', storage)
    await snapshotVersion('design-x', makeBoxDoc(), 'new', storage)
    const list = await listVersions('design-x', storage)
    expect(list.map((v) => v.name)).toEqual(['new', 'old'])
  })

  it('assigns a non-empty default name when the given name is blank', async () => {
    const storage = makeFakeStorage()
    const meta = await snapshotVersion('design-x', makeBoxDoc(), '   ', storage)
    expect(meta.name.trim().length).toBeGreaterThan(0)
  })
})

describe('loadVersion', () => {
  it('round-trips the doc exactly (serializeDoc equality)', async () => {
    const storage = makeFakeStorage()
    const doc = makeBoxDoc('roundtrip', [10, 20, 30])
    const meta = await snapshotVersion('design-x', doc, 'v1', storage)
    const loaded = await loadVersion('design-x', meta.id, storage)
    expect(loaded).not.toBeNull()
    expect(serializeDoc(loaded!)).toBe(serializeDoc(doc))
  })

  it('each snapshot keeps its own doc state (snapshots are independent)', async () => {
    const storage = makeFakeStorage()
    const doc1 = makeBoxDoc('state-1', [20, 20, 20])
    const m1 = await snapshotVersion('design-x', doc1, 'before', storage)
    const doc2 = makeBoxDoc('state-1', [30, 20, 20])
    const m2 = await snapshotVersion('design-x', doc2, 'after', storage)

    const loaded1 = await loadVersion('design-x', m1.id, storage)
    const loaded2 = await loadVersion('design-x', m2.id, storage)
    expect(serializeDoc(loaded1!)).toBe(serializeDoc(doc1))
    expect(serializeDoc(loaded2!)).toBe(serializeDoc(doc2))
    expect(loaded1!.nodes['box_0'].size).toEqual([20, 20, 20])
    expect(loaded2!.nodes['box_0'].size).toEqual([30, 20, 20])
  })

  it('returns null for an unknown version id', async () => {
    const storage = makeFakeStorage()
    expect(await loadVersion('design-x', 'nope', storage)).toBeNull()
  })
})

describe('deleteVersion', () => {
  it('removes the snapshot from the list and from storage', async () => {
    const storage = makeFakeStorage()
    const m1 = await snapshotVersion('design-x', makeBoxDoc(), 'keep', storage)
    const m2 = await snapshotVersion('design-x', makeBoxDoc(), 'drop', storage)
    await deleteVersion('design-x', m2.id, storage)

    const list = await listVersions('design-x', storage)
    expect(list.map((v) => v.name)).toEqual(['keep'])
    expect(await loadVersion('design-x', m2.id, storage)).toBeNull()
    expect(await loadVersion('design-x', m1.id, storage)).not.toBeNull()
  })

  it('deleting a nonexistent id does not throw', async () => {
    const storage = makeFakeStorage()
    await expect(deleteVersion('design-x', 'ghost', storage)).resolves.toBeUndefined()
  })
})

describe('isolation and caps', () => {
  it('snapshots of different designs do not leak into each other', async () => {
    const storage = makeFakeStorage()
    await snapshotVersion('design-a', makeBoxDoc('A'), 'a-snap', storage)
    await snapshotVersion('design-b', makeBoxDoc('B'), 'b-snap', storage)
    const la = await listVersions('design-a', storage)
    const lb = await listVersions('design-b', storage)
    expect(la.map((v) => v.name)).toEqual(['a-snap'])
    expect(lb.map((v) => v.name)).toEqual(['b-snap'])
  })

  it('caps history at VERSION_CAP, evicting the oldest', async () => {
    const storage = makeFakeStorage()
    for (let i = 0; i < VERSION_CAP + 3; i++) {
      await snapshotVersion('design-x', makeBoxDoc(), `snap-${String(i).padStart(3, '0')}`, storage)
    }
    const list = await listVersions('design-x', storage)
    expect(list).toHaveLength(VERSION_CAP)
    // Newest survives at the front; the oldest three were evicted.
    expect(list[0].name).toBe(`snap-${String(VERSION_CAP + 2).padStart(3, '0')}`)
    expect(list[list.length - 1].name).toBe('snap-003')
    // Evicted docs are really gone, not just unlisted.
    expect(await loadVersion('design-x', 'snap-000', storage)).toBeNull()
  })

  it('a corrupted index degrades to an empty list and recovers on next snapshot', async () => {
    const storage = makeFakeStorage()
    storage.setItem('boolforge:versions:design-x', '{{{ not json')
    expect(await listVersions('design-x', storage)).toEqual([])
    await snapshotVersion('design-x', makeBoxDoc(), 'fresh', storage)
    const list = await listVersions('design-x', storage)
    expect(list.map((v) => v.name)).toEqual(['fresh'])
  })
})

describe('snapshotCurrent', () => {
  it('snapshots the given doc and lists it like any other version', async () => {
    const storage = makeFakeStorage()
    const doc = makeBoxDoc('current-state', [10, 20, 30])
    const meta = await snapshotCurrent('design-x', doc, 'live snapshot', storage)
    expect(meta.name).toBe('live snapshot')

    const list = await listVersions('design-x', storage)
    expect(list.map((v) => v.name)).toEqual(['live snapshot'])

    const loaded = await loadVersion('design-x', meta.id, storage)
    expect(serializeDoc(loaded!)).toBe(serializeDoc(doc))
  })

  it('assigns a non-empty default name when the given name is blank', async () => {
    const storage = makeFakeStorage()
    const meta = await snapshotCurrent('design-x', makeBoxDoc(), '   ', storage)
    expect(meta.name.trim().length).toBeGreaterThan(0)
  })
})

describe('deleteAllVersions', () => {
  it('removes all doc records and the index for that design', async () => {
    const storage = makeFakeStorage()
    await snapshotVersion('design-a', makeBoxDoc('A1'), 'a-1', storage)
    await snapshotVersion('design-a', makeBoxDoc('A2'), 'a-2', storage)

    await deleteAllVersions('design-a', storage)

    // Index is gone and the list is empty.
    expect(await listVersions('design-a', storage)).toEqual([])
    expect(storage.getItem('boolforge:versions:design-a')).toBeNull()
    // Every doc record for the design is really gone, not just unlisted.
    for (const key of Object.keys(storage._data)) {
      expect(key.startsWith('boolforge:ver:design-a:')).toBe(false)
    }
  })

  it("leaves another design's versions untouched", async () => {
    const storage = makeFakeStorage()
    await snapshotVersion('design-a', makeBoxDoc('A'), 'a-snap', storage)
    const bMeta = await snapshotVersion('design-b', makeBoxDoc('B'), 'b-snap', storage)

    await deleteAllVersions('design-a', storage)

    const lb = await listVersions('design-b', storage)
    expect(lb.map((v) => v.name)).toEqual(['b-snap'])
    const loadedB = await loadVersion('design-b', bMeta.id, storage)
    expect(loadedB).not.toBeNull()
    expect(loadedB!.name).toBe('B')
  })

  it('is a no-op for a design with no versions', async () => {
    const storage = makeFakeStorage()
    await expect(deleteAllVersions('ghost', storage)).resolves.toBeUndefined()
  })
})

describe('deleteDesignWithVersions', () => {
  it('deletes the design and its versions, leaving other designs untouched', async () => {
    const storage = makeFakeStorage()
    await saveDesign('design-1', makeBoxDoc('one'), storage)
    await saveDesign('design-2', makeBoxDoc('two'), storage)
    await snapshotVersion('design-1', makeBoxDoc('v1'), 'one-snap', storage)
    await snapshotVersion('design-1', makeBoxDoc('v2'), 'one-older-snap', storage)
    const bMeta = await snapshotVersion('design-2', makeBoxDoc('b'), 'two-snap', storage)

    await deleteDesignWithVersions('design-1', storage)

    // The design itself is gone.
    expect(await loadDesign('design-1', storage)).toBeNull()
    expect((await listDesigns(storage)).map((d) => d.id)).not.toContain('design-1')
    // Its versions are gone too — index AND doc records.
    expect(await listVersions('design-1', storage)).toEqual([])
    expect(storage.getItem('boolforge:versions:design-1')).toBeNull()
    for (const key of Object.keys(storage._data)) {
      expect(key.startsWith('boolforge:ver:design-1:')).toBe(false)
    }
    // The other design and its versions are untouched.
    const loaded2 = await loadDesign('design-2', storage)
    expect(loaded2).not.toBeNull()
    expect(loaded2!.name).toBe('two')
    expect((await listVersions('design-2', storage)).map((v) => v.name)).toEqual(['two-snap'])
    expect(await loadVersion('design-2', bMeta.id, storage)).not.toBeNull()
  })

  it('also works when the design has no versions', async () => {
    const storage = makeFakeStorage()
    await saveDesign('design-3', makeBoxDoc('three'), storage)
    await deleteDesignWithVersions('design-3', storage)
    expect(await loadDesign('design-3', storage)).toBeNull()
  })
})