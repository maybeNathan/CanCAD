// BoolForge — Task 8 unit tests: parse3MF round-trip, findSideBySidePosition,
// meshLargestDim, and the exportDoc ids filter.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import { emptyDoc, type Doc, type ShapeNode, type Vec3 } from '../src/model/types'
import { exportManifold, clearEvalCache } from '../src/geometry/evaluate'
import { meshFromManifold, parseSTL, type TriMesh } from '../src/io/stl'
import { export3MF, parse3MF } from '../src/io/threemf'
import { findSideBySidePosition, meshLargestDim } from '../src/io/project'
import { exportDoc } from '../src/io/exportDoc'

beforeAll(async () => {
  await initKernel()
})

beforeEach(() => {
  clearEvalCache()
})

// ── helpers ────────────────────────────────────────────────────────────────

function makeBoxNode(id: string, name: string, size: Vec3, position: Vec3, parentId: string | null = null): ShapeNode {
  return {
    id,
    name,
    type: 'shape',
    kind: 'box',
    parentId,
    transform: { position, rotation: [0, 0, 0] as Vec3 },
    color: '#e8562a',
    hole: false,
    hidden: false,
    locked: false,
    size,
    params: {},
  }
}

function makeMultiBoxDoc(sizes: Array<{ id: string; name: string; size: Vec3; position: Vec3 }>): Doc {
  const doc = emptyDoc('multi-box')
  for (const b of sizes) {
    doc.nodes[b.id] = makeBoxNode(b.id, b.name, b.size, b.position)
    doc.rootOrder.push(b.id)
  }
  return doc
}

function meshOf(doc: Doc, ids?: string[]): TriMesh {
  const m = exportManifold(doc, ids)
  const mesh = meshFromManifold(m)
  m.delete()
  return mesh
}

function meshBounds(m: { positions: number[] }): { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number } {
  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < m.positions.length; i += 3) {
    minX = Math.min(minX, m.positions[i])
    maxX = Math.max(maxX, m.positions[i])
    minY = Math.min(minY, m.positions[i + 1])
    maxY = Math.max(maxY, m.positions[i + 1])
    minZ = Math.min(minZ, m.positions[i + 2])
    maxZ = Math.max(maxZ, m.positions[i + 2])
  }
  return { minX, maxX, minY, maxY, minZ, maxZ }
}

// ── parse3MF round-trip via export3MF ──────────────────────────────────────

describe('parse3MF (round-trip via export3MF)', () => {
  it('round-trips a box: same triangle count and matching bbox', async () => {
    const doc = emptyDoc('roundtrip')
    doc.nodes.box0 = makeBoxNode('box0', 'Box', [30, 20, 15], [0, 0, 0])
    doc.rootOrder = ['box0']

    const mesh = meshOf(doc)
    expect(mesh.indices.length / 3).toBe(12) // box = 12 tris

    const buf = export3MF(mesh, 'roundtrip-box')
    expect(buf[0]).toBe(0x50) // PK zip magic

    const parsed = await parse3MF(buf.buffer as ArrayBuffer)
    expect(parsed.length).toBe(1)
    expect(parsed[0].indices.length / 3).toBe(12)

    const original = meshBounds(mesh)
    const rt = meshBounds(parsed[0])
    const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 2)
    close(rt.maxX - rt.minX, original.maxX - original.minX) // 30
    close(rt.maxY - rt.minY, original.maxY - original.minY) // 20
    close(rt.maxZ - rt.minZ, original.maxZ - original.minZ) // 15
  })
})

// ── findSideBySidePosition ─────────────────────────────────────────────────

describe('findSideBySidePosition', () => {
  it('returns the start position when nothing is there', () => {
    const doc = emptyDoc('empty-pos')
    const pos = findSideBySidePosition(doc, 40, 30, 0, 0)
    expect(pos).toEqual([0, 0])
  })

  it('finds a clear spot that does not overlap the existing box', () => {
    // Existing 40x30 box at origin occupies x[-20,20], y[-15,15].
    const doc = emptyDoc('occupied')
    doc.nodes.a = makeBoxNode('a', 'A', [40, 30, 10], [0, 0, 0])
    doc.rootOrder = ['a']

    // New 20x20 box: half-extents + eps = 12.
    const [px, py] = findSideBySidePosition(doc, 20, 20, 0, 0)

    const nMinX = px - 10, nMaxX = px + 10
    const nMinY = py - 10, nMaxY = py + 10
    const overlap = nMinX < 20 && nMaxX > -20 && nMinY < 15 && nMaxY > -15
    expect(overlap).toBe(false)

    // Should land on the 25mm spiral grid.
    expect(px % 25).toBeCloseTo(0, 2)
    expect(py % 25).toBeCloseTo(0, 2)
  })

  it('ignores hidden nodes when computing occupancy', () => {
    const doc = emptyDoc('hidden-pos')
    const hidden = makeBoxNode('h', 'Hidden', [40, 30, 10], [0, 0, 0])
    hidden.hidden = true
    doc.nodes.h = hidden
    doc.rootOrder = ['h']

    // Only hidden node occupies the origin — start should still be clear.
    expect(findSideBySidePosition(doc, 20, 20, 0, 0)).toEqual([0, 0])
  })
})

// ── meshLargestDim ─────────────────────────────────────────────────────────

describe('meshLargestDim', () => {
  it('returns 0 for an empty mesh', () => {
    expect(meshLargestDim({ positions: [] })).toBe(0)
  })

  it('returns the largest axis extent in mm', () => {
    // BBox 10 x 20 x 30
    const mesh = { positions: [0, 0, 0, 10, 0, 0, 0, 20, 0, 0, 0, 30] }
    expect(meshLargestDim(mesh)).toBe(30)
  })

  it('returns the exact dimension of a real exported box mesh', () => {
    const doc = emptyDoc('largest-dim')
    doc.nodes.b = makeBoxNode('b', 'B', [15, 25, 35], [0, 0, 0])
    doc.rootOrder = ['b']
    const mesh = meshOf(doc)
    expect(meshLargestDim(mesh)).toBeCloseTo(35, 3)
  })
})

// ── exportDoc ids filter ───────────────────────────────────────────────────

describe('exportDoc ids filter', () => {
  it('exports only the selected node (filename, geometry, and content)', async () => {
    const doc = makeMultiBoxDoc([
      { id: 'boxA', name: 'Alpha', size: [20, 20, 20], position: [0, 0, 0] },
      { id: 'boxB', name: 'Beta', size: [40, 40, 40], position: [0, 0, 0] },
    ])

    const result = await exportDoc(doc, 'stl', ['boxB'])

    // Filename comes from the single selected node.
    expect(result.filename).toBe('Beta.stl')

    // Parse the binary STL back out.
    const parsed = parseSTL(result.data as ArrayBuffer)
    const b = meshBounds(parsed)
    expect(b.maxX - b.minX).toBeCloseTo(40, 3)
    expect(b.maxY - b.minY).toBeCloseTo(40, 3)
    expect(b.maxZ - b.minZ).toBeCloseTo(40, 3)

    // Triangle count should match exporting boxB alone.
    const onlyB = meshOf(doc, ['boxB'])
    expect(parsed.indices.length / 3).toBe(onlyB.indices.length / 3)
  })

  it('exports every node when ids is omitted', async () => {
    const doc = makeMultiBoxDoc([
      { id: 'boxA', name: 'Alpha', size: [20, 20, 20], position: [0, 0, 0] },
      { id: 'boxB', name: 'Beta', size: [40, 40, 40], position: [100, 0, 0] },
    ])

    const result = await exportDoc(doc, 'stl')
    expect(result.filename).toBe('multi-box.stl')

    const parsed = parseSTL(result.data as ArrayBuffer)
    const all = meshOf(doc)
    expect(parsed.indices.length / 3).toBe(all.indices.length / 3)

    // The combined span is much wider than either box alone.
    const b = meshBounds(parsed)
    expect(b.maxX - b.minX).toBeGreaterThan(60)
  })

  it('applies the filter consistently for other formats too', async () => {
    const doc = makeMultiBoxDoc([
      { id: 'boxA', name: 'Alpha', size: [10, 10, 10], position: [0, 0, 0] },
      { id: 'boxB', name: 'Beta', size: [50, 50, 50], position: [0, 0, 0] },
    ])

    // OBJ with ids → only Beta (named 'Beta.obj').
    const objRes = await exportDoc(doc, 'obj', ['boxB'])
    expect(objRes.filename).toBe('Beta.obj')
    expect((objRes.data as string).includes('Beta')).toBe(true)

    // 3MF with ids → Beta object inside.
    const mfRes = await exportDoc(doc, '3mf', ['boxB'])
    expect(mfRes.filename).toBe('Beta.3mf')
  })
})
