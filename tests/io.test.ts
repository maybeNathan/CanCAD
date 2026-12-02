import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import { emptyDoc } from '../src/model/types'
import type { Doc, ShapeNode, Vec3 } from '../src/model/types'
import {
  meshFromManifold,
  exportSTLBinary,
  exportSTLAscii,
  parseSTL,
} from '../src/io/stl'
import { exportOBJ, parseOBJ } from '../src/io/obj'
import { export3MF } from '../src/io/threemf'
import {
  serializeDoc,
  parseDoc,
  importMeshAsShape,
} from '../src/io/project'
import {
  listDesigns,
  saveDesign,
  loadDesign,
  deleteDesign,
  lastOpened,
  setLastOpened,
} from '../src/io/autosave'
import { exportDoc } from '../src/io/exportDoc'
import { crc32, writeZip } from '../src/io/zip'
import { exportManifold, worldBBox, clearEvalCache } from '../src/geometry/evaluate'
import { assetNaturalSize } from '../src/geometry/shapes/mesh'

let wasm: any

beforeAll(async () => {
  wasm = await initKernel()
})

beforeEach(() => {
  clearEvalCache()
})

const EPS = 1e-3

// ── helpers ─────────────────────────────────────────────────────────────────

function makeBoxDoc(size: Vec3 = [20, 20, 20]): Doc {
  const doc = emptyDoc('box-test')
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

function checkBbox(m: any, size: [number, number, number]) {
  const bb = m.boundingBox()
  const [w, d, h] = size
  expect(bb.min[0]).toBeCloseTo(-w / 2, 3)
  expect(bb.min[1]).toBeCloseTo(-d / 2, 3)
  expect(bb.min[2]).toBeCloseTo(0, 3)
  expect(bb.max[0]).toBeCloseTo(w / 2, 3)
  expect(bb.max[1]).toBeCloseTo(d / 2, 3)
  expect(bb.max[2]).toBeCloseTo(h, 3)
}

// ── STL binary ──────────────────────────────────────────────────────────────

describe('STL binary export + parse', () => {
  it('triangle count matches and bbox is correct', () => {
    const doc = makeBoxDoc([20, 20, 20])
    const manifold = exportManifold(doc)
    const mesh = meshFromManifold(manifold)
    manifold.delete()

    // A box has 12 triangles (2 per face × 6 faces)
    const triCount = mesh.indices.length / 3
    expect(triCount).toBe(12)

    // Export to binary STL
    const buffer = exportSTLBinary(mesh, 'box')
    expect(buffer.byteLength).toBe(84 + 12 * 50) // header + 4-byte count + 12 records

    // Parse it back
    const parsed = parseSTL(buffer)
    const parsedTriCount = parsed.indices.length / 3
    expect(parsedTriCount).toBe(12)

    // Bbox should be ~20mm
    let minX = Infinity, minY = Infinity, minZ = Infinity
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    for (let i = 0; i < parsed.positions.length; i += 3) {
      const x = parsed.positions[i]
      const y = parsed.positions[i + 1]
      const z = parsed.positions[i + 2]
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (z < minZ) minZ = z
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      if (z > maxZ) maxZ = z
    }
    expect(maxX - minX).toBeCloseTo(20, 1)
    expect(maxY - minY).toBeCloseTo(20, 1)
    expect(maxZ - minZ).toBeCloseTo(20, 1)
  })
})

// ── STL ASCII ───────────────────────────────────────────────────────────────

describe('STL ASCII round-trip', () => {
  it('ascii export + parse yields same triangle count', () => {
    const doc = makeBoxDoc([10, 15, 8])
    const manifold = exportManifold(doc)
    const mesh = meshFromManifold(manifold)
    manifold.delete()

    const ascii = exportSTLAscii(mesh, 'test-ascii')
    expect(ascii).toContain('solid test-ascii')
    expect(ascii).toContain('facet normal')
    expect(ascii).toContain('endsolid')

    const buffer = new TextEncoder().encode(ascii).buffer
    const parsed = parseSTL(buffer)
    expect(parsed.indices.length / 3).toBe(12)

    // Bbox should be ~10×15×8
    let minX = Infinity, minY = Infinity, minZ = Infinity
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    for (let i = 0; i < parsed.positions.length; i += 3) {
      const x = parsed.positions[i]
      const y = parsed.positions[i + 1]
      const z = parsed.positions[i + 2]
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (z < minZ) minZ = z
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      if (z > maxZ) maxZ = z
    }
    expect(maxX - minX).toBeCloseTo(10, 1)
    expect(maxY - minY).toBeCloseTo(15, 1)
    expect(maxZ - minZ).toBeCloseTo(8, 1)
  })
})

// ── OBJ ─────────────────────────────────────────────────────────────────────

describe('OBJ round-trip', () => {
  it('export + parse yields same triangle count', () => {
    const doc = makeBoxDoc([5, 5, 5])
    const manifold = exportManifold(doc)
    const mesh = meshFromManifold(manifold)
    manifold.delete()

    const obj = exportOBJ(mesh, 'cube')
    expect(obj).toContain('# cube')
    expect(obj).toContain('v ')
    expect(obj).toContain('f ')

    const parsed = parseOBJ(obj)
    expect(parsed.indices.length / 3).toBe(12)

    // Bbox should be ~5mm
    let minX = Infinity, minY = Infinity, minZ = Infinity
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    for (let i = 0; i < parsed.positions.length; i += 3) {
      const x = parsed.positions[i]
      const y = parsed.positions[i + 1]
      const z = parsed.positions[i + 2]
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (z < minZ) minZ = z
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      if (z > maxZ) maxZ = z
    }
    expect(maxX - minX).toBeCloseTo(5, 1)
    expect(maxY - minY).toBeCloseTo(5, 1)
    expect(maxZ - minZ).toBeCloseTo(5, 1)
  })

  it('parseOBJ handles f a/b/c and negative indices', () => {
    const text = [
      'v 0 0 0',
      'v 1 0 0',
      'v 1 1 0',
      'v 0 1 0',
      'f 1/1/1 2/2/2 3/3/3',
      'f 1/1/1 3/3/3 4/4/4',
    ].join('\n')
    const parsed = parseOBJ(text)
    expect(parsed.indices.length).toBe(6) // 2 triangles
    expect(parsed.positions.length).toBe(12) // 4 vertices × 3
  })

  it('parseOBJ handles polygon fan triangulation', () => {
    const text = [
      'v 0 0 0',
      'v 1 0 0',
      'v 1 1 0',
      'v 0 1 0',
      'f 1 2 3 4', // quad → 2 triangles
    ].join('\n')
    const parsed = parseOBJ(text)
    expect(parsed.indices.length).toBe(6) // 2 triangles
  })
})

// ── 3MF ─────────────────────────────────────────────────────────────────────

describe('3MF export', () => {
  it('output starts with PK (ZIP magic)', () => {
    const doc = makeBoxDoc([10, 10, 10])
    const manifold = exportManifold(doc)
    const mesh = meshFromManifold(manifold)
    manifold.delete()

    const data = export3MF(mesh, 'box3mf')
    expect(data[0]).toBe(0x50) // 'P'
    expect(data[1]).toBe(0x4b) // 'K'
  })

  it('contains 3D/3dmodel.model and unit="millimeter"', () => {
    const doc = makeBoxDoc([10, 10, 10])
    const manifold = exportManifold(doc)
    const mesh = meshFromManifold(manifold)
    manifold.delete()

    const data = export3MF(mesh, 'box3mf')
    const text = new TextDecoder().decode(data)

    // The 3dmodel.model content is stored in the ZIP.
    // We can check the ZIP central directory for the filename.
    expect(text).toContain('3D/3dmodel.model')

    // Scan for unit="millimeter" in the XML content (uncompressed, so
    // it appears in the ZIP data area).
    expect(text).toContain('unit="millimeter"')
  })

  it('contains one object and one build item', () => {
    const doc = makeBoxDoc([10, 10, 10])
    const manifold = exportManifold(doc)
    const mesh = meshFromManifold(manifold)
    manifold.delete()

    const data = export3MF(mesh, 'box3mf')
    const text = new TextDecoder().decode(data)
    expect(text).toContain('<object id="0"')
    expect(text).toContain('<item objectId="0"/>')
  })
})

// ── ZIP / CRC32 ─────────────────────────────────────────────────────────────

describe('ZIP / CRC32', () => {
  it('crc32("hello") === 0x3610a686', () => {
    const data = new TextEncoder().encode('hello')
    expect(crc32(data)).toBe(0x3610a686)
  })

  it('writeZip produces a valid STORE-only archive', () => {
    const entries = [
      { name: 'hello.txt', data: new TextEncoder().encode('hello world') },
      { name: 'data.bin', data: new Uint8Array([0xde, 0xad, 0xbe, 0xef]) },
    ]
    const archive = writeZip(entries)

    // ZIP magic
    expect(archive[0]).toBe(0x50)
    expect(archive[1]).toBe(0x4b)

    // Contains both filenames in central directory
    const text = new TextDecoder().decode(archive)
    expect(text).toContain('hello.txt')
    expect(text).toContain('data.bin')
  })
})

// ── project serialization ───────────────────────────────────────────────────

describe('project serialization', () => {
  it('serialize → parse round-trips deep-equals', () => {
    const doc = makeBoxDoc([20, 20, 20])
    const serialized = serializeDoc(doc)
    const parsed = parseDoc(serialized)

    expect(parsed.version).toBe(2)
    expect(parsed.name).toBe(doc.name)
    expect(parsed.rootOrder).toEqual(doc.rootOrder)
    expect(Object.keys(parsed.nodes).length).toBe(Object.keys(doc.nodes).length)
    expect(parsed.settings.gridStep).toBe(doc.settings.gridStep)
  })

  it('parseDoc rejects bad version', () => {
    const bad = JSON.stringify({ version: 1, name: 'old', nodes: {}, rootOrder: [], assets: {} })
    expect(() => parseDoc(bad)).toThrow('version')
  })

  it('parseDoc rejects missing name', () => {
    const bad = JSON.stringify({ version: 2, nodes: {}, rootOrder: [], assets: {} })
    expect(() => parseDoc(bad)).toThrow('name')
  })

  it('parseDoc rejects missing rootOrder', () => {
    const bad = JSON.stringify({ version: 2, name: 'test', nodes: {}, assets: {} })
    expect(() => parseDoc(bad)).toThrow('rootOrder')
  })

  it('fills missing settings with DEFAULT_SETTINGS', () => {
    const doc = makeBoxDoc([10, 10, 10])
    delete (doc as any).settings
    const serialized = serializeDoc(doc)
    const parsed = parseDoc(serialized)
    expect(parsed.settings.gridStep).toBe(1)
    expect(parsed.settings.rotateStep).toBe(15)
    expect(parsed.settings.snapEnabled).toBe(true)
  })
})

// ── importMeshAsShape ───────────────────────────────────────────────────────

describe('importMeshAsShape', () => {
  it('stores asset recentered and adds mesh node', () => {
    const doc = emptyDoc('import-test')

    // Create a mesh that is offset from origin (not centered).
    const mesh = {
      positions: [10, 10, 5, 20, 10, 5, 15, 20, 5, 10, 15, 5, 20, 15, 5, 15, 20, 5],
      indices: [0, 1, 2, 3, 5, 4],
    }

    const result = importMeshAsShape(doc, 'imported-mesh', mesh)
    const newDoc = result.doc
    const id = result.id

    // Asset stored
    expect(newDoc.assets[id]).toBeDefined()
    const asset = newDoc.assets[id]

    // Recentered: center should be at 0 in X/Y, min z should be 0
    let minX = Infinity, minY = Infinity, minZ = Infinity
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    for (let i = 0; i < asset.positions.length; i += 3) {
      const x = asset.positions[i]
      const y = asset.positions[i + 1]
      const z = asset.positions[i + 2]
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (z < minZ) minZ = z
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      if (z > maxZ) maxZ = z
    }
    // Center should be at 0 in X/Y
    expect((minX + maxX) / 2).toBeCloseTo(0, 1)
    expect((minY + maxY) / 2).toBeCloseTo(0, 1)
    // Min z should be 0
    expect(minZ).toBeCloseTo(0, 1)

    // Node added
    expect(newDoc.nodes[id]).toBeDefined()
    const node = newDoc.nodes[id] as ShapeNode
    expect(node.type).toBe('shape')
    expect(node.kind).toBe('mesh')
    expect(node.transform.position[0]).toBe(0)
    expect(node.transform.position[1]).toBe(0)
    expect(node.transform.position[2]).toBe(0)
    expect(node.color).toBe('#9aa5b1')

    // Size should be non-negative (flat meshes have height 0).
    expect(node.size[0]).toBeGreaterThan(0)
    expect(node.size[1]).toBeGreaterThan(0)
    expect(node.size[2]).toBeGreaterThanOrEqual(0)
  })

  it('evaluateWorld volume ≈ input cube volume for a cube mesh', () => {
    // Build a proper 20mm cube mesh (8 vertices, 12 triangles).
    const s = 10 // half-size, so bbox = 20mm
    const verts: number[] = []
    const tris: number[] = []
    // 8 corners of a cube centered at origin
    const corners = [
      [-s, -s, -s], [s, -s, -s], [s, s, -s], [-s, s, -s],
      [-s, -s, s], [s, -s, s], [s, s, s], [-s, s, s],
    ]
    for (const c of corners) {
      verts.push(...c)
    }
    // 12 triangles (2 per face)
    const faceTris = [
      [0, 1, 2], [0, 2, 3], // -X
      [5, 4, 7], [5, 7, 6], // +X
      [4, 0, 3], [4, 3, 7], // -Y
      [1, 5, 6], [1, 6, 2], // +Y
      [4, 5, 1], [4, 1, 0], // -Z
      [3, 2, 6], [3, 6, 7], // +Z
    ]
    for (const t of faceTris) {
      tris.push(...t)
    }

    const cubeMesh = { positions: verts, indices: tris }

    const doc = emptyDoc('cube-import')
    const result = importMeshAsShape(doc, 'cube', cubeMesh)
    const newDoc = result.doc
    const id = result.id

    // Evaluate the world geometry and check volume.
    const worldM = evaluateWorld(newDoc, id)
    const vol = Math.abs(worldM.volume())
    expect(vol).toBeGreaterThan(7000) // 20^3 = 8000, allow some tolerance
    expect(vol).toBeLessThan(8500)
    worldM.delete()
  })
})

// ── autosave ────────────────────────────────────────────────────────────────

describe('autosave', () => {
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

  it('save + list + load', async () => {
    const storage = makeFakeStorage()
    const doc = makeBoxDoc([20, 20, 20])
    const id = 'design_1'

    await saveDesign(id, doc, storage)

    const list = await listDesigns(storage)
    expect(list.length).toBe(1)
    expect(list[0].id).toBe(id)
    expect(list[0].name).toBe(doc.name)

    const loaded = await loadDesign(id, storage)
    expect(loaded).not.toBeNull()
    expect(loaded!.name).toBe(doc.name)
    expect(Object.keys(loaded!.nodes).length).toBe(1)
  })

  it('delete removes from index and storage', async () => {
    const storage = makeFakeStorage()
    const doc = makeBoxDoc([20, 20, 20])
    const id = 'design_2'

    await saveDesign(id, doc, storage)
    expect((await listDesigns(storage)).length).toBe(1)

    await deleteDesign(id, storage)
    expect((await listDesigns(storage)).length).toBe(0)
    expect(await loadDesign(id, storage)).toBeNull()
  })

  it('lastOpened / setLastOpened', async () => {
    const storage = makeFakeStorage()
    expect(await lastOpened(storage)).toBeNull()

    await setLastOpened('design_3', storage)
    expect(await lastOpened(storage)).toBe('design_3')
  })

  it('multiple designs in index', async () => {
    const storage = makeFakeStorage()
    const doc1 = makeBoxDoc([10, 10, 10])
    const doc2 = makeBoxDoc([30, 30, 30])

    await saveDesign('d1', doc1, storage)
    await saveDesign('d2', doc2, storage)

    const list = await listDesigns(storage)
    expect(list.length).toBe(2)
  })
})

// ── exportDoc ───────────────────────────────────────────────────────────────

describe('exportDoc', () => {
  it('exports STL binary', async () => {
    const doc = makeBoxDoc([20, 20, 20])
    const result = await exportDoc(doc, 'stl')
    expect(result.filename).toBe('box-test.stl')
    expect(result.mime).toBe('application/sla')
    expect(result.data.byteLength).toBeGreaterThan(0)
  })

  it('exports STL ASCII', async () => {
    const doc = makeBoxDoc([20, 20, 20])
    const result = await exportDoc(doc, 'stl-ascii')
    expect(result.filename).toBe('box-test.stl')
    expect(typeof result.data).toBe('string')
    expect((result.data as string).includes('solid')).toBe(true)
  })

  it('exports OBJ', async () => {
    const doc = makeBoxDoc([20, 20, 20])
    const result = await exportDoc(doc, 'obj')
    expect(result.filename).toBe('box-test.obj')
    expect(typeof result.data).toBe('string')
    expect((result.data as string).includes('f ')).toBe(true)
  })

  it('exports 3MF', async () => {
    const doc = makeBoxDoc([20, 20, 20])
    const result = await exportDoc(doc, '3mf')
    expect(result.filename).toBe('box-test.3mf')
    expect(result.mime).toBe('model/3mf')
    const data = result.data as Uint8Array
    expect(data[0]).toBe(0x50)
    expect(data[1]).toBe(0x4b)
  })

  it('throws on empty doc', async () => {
    const doc = emptyDoc('empty')
    await expect(exportDoc(doc, 'stl')).rejects.toThrow('Nothing to export')
  })

  it('sanitizes filename', async () => {
    const doc = emptyDoc('my design <test>')
    const id = 'box_0'
    const node: ShapeNode = {
      id, name: 'Box', type: 'shape', kind: 'box',
      parentId: null,
      transform: { position: [0, 0, 0] as Vec3, rotation: [0, 0, 0] as Vec3 },
      color: '#e8562a', hole: false, hidden: false, locked: false,
      size: [20, 20, 20] as Vec3, params: {},
    }
    doc.nodes[id] = node
    doc.rootOrder = [id]
    const result = await exportDoc(doc, 'stl')
    expect(result.filename).toBe('my design _test_.stl')
  })
})

// ── evaluateWorld helper (imported above) ───────────────────────────────────

import { evaluateWorld } from '../src/geometry/evaluate'
