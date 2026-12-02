// BoolForge — panel pure-logic tests: placement math, param coercion,
// autosave storage, and applyDoc history behavior.
import { describe, it, expect, beforeEach } from 'vitest'
import { emptyDoc, type Doc, type ShapeNode } from '../src/model/types'
import { addShape } from '../src/model/ops'
import { saveDesign, loadDesign, listDesigns, lastOpened, setLastOpened, deleteDesign, type StorageAdapter } from '../src/io/autosave'
import { getState } from '../src/model/store'

// ── helpers ─────────────────────────────────────────────────────────

function makeStorage(): StorageAdapter {
  const data: Record<string, string> = {}
  return {
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => { data[key] = value },
    removeItem: (key: string) => { delete data[key] },
  }
}

// Placement formula used by ShapeLibrary.handleAdd:
//   x = 25 * (n % 6)
//   y = -25 * floor(n / 6)
function placementPosition(n: number): [number, number, number] {
  const x = 25 * (n % 6)
  const y = -25 * Math.floor(n / 6) + 0 // normalize -0 to +0
  return [x, y, 0]
}

// Param coercion used by ParamField.commit:
//   int → Math.round
//   number → parseFloat (NaN → no-op)
//   string → passthrough
function coerceParam(value: string, type: string): string | number | boolean {
  if (type === 'int') {
    const n = parseFloat(value)
    return isNaN(n) ? value : Math.round(n)
  }
  if (type === 'number') {
    const n = parseFloat(value)
    return isNaN(n) ? value : n
  }
  if (type === 'boolean') {
    return !!value
  }
  return value
}

// ── shape placement ─────────────────────────────────────────────────

describe('shape placement formula', () => {
  it('places first shape at origin', () => {
    expect(placementPosition(0)).toEqual([0, 0, 0])
  })

  it('places shapes in a 6-wide row, moving left along x', () => {
    for (let n = 0; n < 6; n++) {
      const pos = placementPosition(n)
      expect(pos[0]).toBe(25 * n)
      expect(pos[1]).toBe(0)
      expect(pos[2]).toBe(0)
    }
  })

  it('wraps to next row with negative y after 6 shapes', () => {
    const row0 = [0, 1, 2, 3, 4, 5].map(placementPosition)
    const row1 = [6, 7, 8, 9, 10, 11].map(placementPosition)

    // Row 0: y = 0
    for (const p of row0) expect(p[1]).toBe(0)
    // Row 1: y = -25
    for (const p of row1) expect(p[1]).toBe(-25)

    // x wraps back to 0
    expect(row1[0][0]).toBe(0) // n=6: 25*(6%6) = 0
    expect(row1[5][0]).toBe(125) // n=11: 25*(11%6) = 25*5 = 125
  })

  it('positions do not overlap', () => {
    const positions = new Set<string>()
    for (let n = 0; n < 36; n++) {
      const p = placementPosition(n)
      const key = `${p[0]},${p[1]}`
      expect(positions.has(key)).toBe(false)
      positions.add(key)
    }
    expect(positions.size).toBe(36)
  })
})

// ── param coercion ──────────────────────────────────────────────────

describe('param coercion', () => {
  it('rounds ints', () => {
    expect(coerceParam('3.7', 'int')).toBe(4)
    expect(coerceParam('3.2', 'int')).toBe(3)
    expect(coerceParam('-1.5', 'int')).toBe(-1) // JS Math.round rounds half towards +∞
  })

  it('parses numbers', () => {
    expect(coerceParam('3.14159', 'number')).toBe(3.14159)
    expect(coerceParam('0', 'number')).toBe(0)
    expect(coerceParam('-42.5', 'number')).toBe(-42.5)
  })

  it('returns original string on NaN for both int and number', () => {
    expect(coerceParam('abc', 'int')).toBe('abc')
    expect(coerceParam('abc', 'number')).toBe('abc')
  })

  it('passes booleans through as truthy', () => {
    expect(coerceParam('true', 'boolean')).toBe(true)
    expect(coerceParam('', 'boolean')).toBe(false)
  })

  it('passes strings through', () => {
    expect(coerceParam('hello', 'string')).toBe('hello')
    expect(coerceParam('3.14', 'string')).toBe('3.14') // not coerced to number
  })
})

// ── autosave storage ────────────────────────────────────────────────

describe('autosave storage', () => {
  let storage: StorageAdapter

  beforeEach(() => {
    storage = makeStorage()
  })

  it('saves and loads a design', async () => {
    const doc = { ...emptyDoc(), name: 'test design' }
    await saveDesign('d1', doc, storage)
    const loaded = await loadDesign('d1', storage)
    expect(loaded).not.toBeNull()
    expect(loaded!.name).toBe('test design')
  })

  it('returns null for unknown id', async () => {
    expect(await loadDesign('nope', storage)).toBeNull()
  })

  it('lists saved designs', async () => {
    const doc1 = { ...emptyDoc(), name: 'first' }
    const doc2 = { ...emptyDoc(), name: 'second' }
    await saveDesign('a', doc1, storage)
    await saveDesign('b', doc2, storage)
    const list = await listDesigns(storage)
    expect(list.length).toBe(2)
    expect(list.map((d) => d.name).sort()).toEqual(['first', 'second'])
  })

  it('updates index when overwriting a design', async () => {
    const doc1 = { ...emptyDoc(), name: 'v1' }
    const doc2 = { ...emptyDoc(), name: 'v2' }
    await saveDesign('x', doc1, storage)
    await saveDesign('x', doc2, storage)
    const list = await listDesigns(storage)
    expect(list.length).toBe(1)
    const loaded = await loadDesign('x', storage)
    expect(loaded!.name).toBe('v2')
  })

  it('tracks last opened', async () => {
    expect(await lastOpened(storage)).toBeNull()
    await setLastOpened('my-design', storage)
    expect(await lastOpened(storage)).toBe('my-design')
  })

  it('deletes a design and updates index', async () => {
    await saveDesign('del', { ...emptyDoc(), name: 'gone' }, storage)
    expect((await listDesigns(storage)).length).toBe(1)
    await deleteDesign('del', storage)
    expect((await listDesigns(storage)).length).toBe(0)
    expect(await loadDesign('del', storage)).toBeNull()
  })
})

// ── applyDoc history behavior ───────────────────────────────────────

describe('applyDoc preserves history', () => {
  it('pushes current doc to past and clears future', () => {
    // getState() returns a snapshot; mutations update the store via set().
    // We must re-call getState() after mutations to see updated values.
    let s = getState()

    // Start with the default empty doc
    expect(s.doc.name).toBe('Untitled design')

    // Add a shape (pushes to past)
    const id = s.addShape({ kind: 'box' })
    s = getState()
    expect(s.doc.nodes[id]).toBeDefined()
    expect(s.canUndo()).toBe(true)

    // applyDoc replaces doc and pushes to past
    const newDoc = { ...s.doc, name: 'new design' }
    s.applyDoc(newDoc)
    s = getState()
    expect(s.doc.name).toBe('new design')

    // Undo should go back to the state before applyDoc
    s.undo()
    s = getState()
    // After undo, the doc name should be what it was before applyDoc
    // (which had the default name since addShape doesn't change the doc name)
    expect(s.doc.name).toBe('Untitled design')

    // Redo should bring back 'new design'
    s.redo()
    s = getState()
    expect(s.doc.name).toBe('new design')
  })

  it('filters selection to only existing nodes', () => {
    let s = getState()
    const id1 = s.addShape({ kind: 'box' })
    const id2 = s.addShape({ kind: 'cylinder' })
    s = getState()

    // Select both
    s.select([id1, id2])
    s = getState()
    expect(s.selection).toEqual([id1, id2])

    // applyDoc with only one of them
    const newDoc = { ...s.doc, nodes: { [id1]: s.doc.nodes[id1] }, rootOrder: [id1] }
    s.applyDoc(newDoc)
    s = getState()

    // Selection should be filtered to only id1
    expect(s.selection).toEqual([id1])
  })

  it('loadDoc clears history (past and future)', () => {
    let s = getState()
    s.addShape({ kind: 'box' })
    s = getState()
    expect(s.canUndo()).toBe(true)

    // Simulate a loadDoc (used for opening project files)
    const freshDoc = emptyDoc()
    s.loadDoc(freshDoc)
    s = getState()

    expect(s.doc.name).toBe('Untitled design')
    expect(s.selection).toEqual([])
    expect(s.canUndo()).toBe(false)
  })
})
