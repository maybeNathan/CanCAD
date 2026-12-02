import { describe, it, expect } from 'vitest'
import {
  listDesigns,
  saveDesign,
  loadDesign,
  deleteDesign,
  renameDesign,
  duplicateDesign,
  saveThumbnail,
  loadThumbnail,
  type StorageAdapter,
} from '../src/io/autosave'
import { emptyDoc } from '../src/model/types'
import type { Doc, ShapeNode, Vec3 } from '../src/model/types'

function makeFakeStorage(): StorageAdapter & { _data: Record<string, string> } {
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

describe('renameDesign', () => {
  it('updates the design name in the index', async () => {
    const storage = makeFakeStorage()
    const doc = makeBoxDoc('original-name')
    await saveDesign('design_1', doc, storage)

    await renameDesign('design_1', 'new-name', storage)

    const list = await listDesigns(storage)
    expect(list.length).toBe(1)
    expect(list[0].name).toBe('new-name')
  })

  it('does nothing for unknown id', async () => {
    const storage = makeFakeStorage()
    await renameDesign('nonexistent', 'whatever', storage)
    const list = await listDesigns(storage)
    expect(list.length).toBe(0)
  })
})

describe('duplicateDesign', () => {
  it('creates a copy with a new id and "(copy)" suffix', async () => {
    const storage = makeFakeStorage()
    const doc = makeBoxDoc('original')
    await saveDesign('design_1', doc, storage)

    const newId = await duplicateDesign('design_1', storage)

    expect(newId).not.toBe('design_1')
    expect(newId.startsWith('id_')).toBe(true)

    const list = await listDesigns(storage)
    expect(list.length).toBe(2)

    const copy = list.find((d) => d.id === newId)!
    expect(copy.name).toBe('original (copy)')

    // Original still loads correctly.
    const loadedOrig = await loadDesign('design_1', storage)
    expect(loadedOrig).not.toBeNull()
    expect(loadedOrig!.name).toBe('original')
  })

  it('throws when source design does not exist', async () => {
    const storage = makeFakeStorage()
    await expect(duplicateDesign('nonexistent', storage)).rejects.toThrow('not found')
  })

  it('re-keys all node ids in the copy', async () => {
    const storage = makeFakeStorage()
    const doc = emptyDoc('multi-node')
    const n1 = 'node_a'
    const n2 = 'node_b'
    const nodeA: ShapeNode = {
      id: n1, name: 'A', type: 'shape', kind: 'box',
      parentId: null,
      transform: { position: [0, 0, 0] as Vec3, rotation: [0, 0, 0] as Vec3 },
      color: '#e8562a', hole: false, hidden: false, locked: false,
      size: [10, 10, 10] as Vec3, params: {},
    }
    const nodeB: ShapeNode = {
      id: n2, name: 'B', type: 'shape', kind: 'cylinder',
      parentId: null,
      transform: { position: [0, 0, 0] as Vec3, rotation: [0, 0, 0] as Vec3 },
      color: '#f2a33a', hole: false, hidden: false, locked: false,
      size: [10, 10, 10] as Vec3, params: {},
    }
    doc.nodes[n1] = nodeA
    doc.nodes[n2] = nodeB
    doc.rootOrder = [n1, n2]

    await saveDesign('design_1', doc, storage)
    const newId = await duplicateDesign('design_1', storage)

    const copy = await loadDesign(newId, storage)
    expect(copy).not.toBeNull()

    // All nodes should have new ids.
    const copyNodeIds = Object.keys(copy!.nodes)
    expect(copyNodeIds).not.toContain(n1)
    expect(copyNodeIds).not.toContain(n2)
    expect(copyNodeIds.length).toBe(2)
  })
})

describe('deleteDesign', () => {
  it('removes the design and its index entry', async () => {
    const storage = makeFakeStorage()
    await saveDesign('design_1', makeBoxDoc('a'), storage)
    await saveDesign('design_2', makeBoxDoc('b'), storage)
    expect((await listDesigns(storage)).length).toBe(2)

    await deleteDesign('design_1', storage)

    const list = await listDesigns(storage)
    expect(list.length).toBe(1)
    expect(list[0].id).toBe('design_2')
    expect(await loadDesign('design_1', storage)).toBeNull()
  })
})

describe('saveThumbnail / loadThumbnail', () => {
  it('saves and loads a thumbnail data URL', async () => {
    const storage = makeFakeStorage()
    const dataUrl = 'data:image/png;base64,iVBORw0KGgo='

    await saveThumbnail('design_1', dataUrl, storage)
    expect(await loadThumbnail('design_1', storage)).toBe(dataUrl)
  })

  it('returns null for unknown id', async () => {
    const storage = makeFakeStorage()
    expect(await loadThumbnail('nonexistent', storage)).toBeNull()
  })

  it('overwrites previous thumbnail', async () => {
    const storage = makeFakeStorage()
    await saveThumbnail('design_1', 'data:image/png;base64,old', storage)
    await saveThumbnail('design_1', 'data:image/png;base64,new', storage)
    expect(await loadThumbnail('design_1', storage)).toBe('data:image/png;base64,new')
  })
})
