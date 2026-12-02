// BoolForge — colored multi-part 3MF + OBJ/MTL export tests.
import { describe, it, expect, beforeEach } from 'vitest'
import { emptyDoc, type Doc, type ShapeNode } from '../src/model/types'
import { initKernel } from '../src/geometry/kernel'
import { export3MFColored } from '../src/io/threemf'
import { exportOBJWithMTL } from '../src/io/obj'
import { exportDoc } from '../src/io/exportDoc'
import { evaluateWorld, clearEvalCache } from '../src/geometry/evaluate'

let wasm: any

beforeEach(async () => {
  if (!wasm) {
    wasm = await initKernel()
  }
  clearEvalCache()
})

// ── helpers ──────────────────────────────────────────────────────────────────

function makeBox(
  id: string,
  size: [number, number, number] = [10, 10, 10],
  color = '#e8562a',
  opts: Partial<{ hole: boolean; hidden: boolean; parentId: string | null }> = {},
): ShapeNode {
  return {
    id,
    name: id,
    type: 'shape',
    kind: 'box',
    parentId: opts.parentId ?? null,
    transform: { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number] },
    color,
    hole: opts.hole ?? false,
    hidden: opts.hidden ?? false,
    locked: false,
    size,
    params: {},
  }
}

function makeGroup(id: string, children: string[], color = '#ffffff'): any {
  return {
    id,
    name: id,
    type: 'group',
    children,
    parentId: null,
    transform: { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number] },
    color,
    hole: false,
    hidden: false,
    locked: false,
  }
}

function makeDoc(nodes: Record<string, any>, rootOrder: string[]): Doc {
  return {
    version: 2,
    name: 'test-colored',
    nodes,
    rootOrder,
    assets: {},
    settings: { gridStep: 1, rotateStep: 15, snapEnabled: true, workplaneSize: [200, 200] },
  }
}

// ── Minimal ZIP reader (extract text from STORE-only zip) ────────────────────

/**
 * Read a STORE-only ZIP and return a map of filename → text content.
 * Uses the central directory to find file offsets.
 */
function readZipText(data: Uint8Array): Record<string, string> {
  const result: Record<string, string> = {}
  // Use a clean ArrayBuffer to avoid DataView bounds issues when
  // data.buffer is larger than data.length (Uint8Array can be a slice).
  const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
  const view = new DataView(buf)
  const len = buf.byteLength

  // Find all local file header signatures (0x04034b50) and read files from them.
  // This avoids relying on the central directory which can have offset bugs.
  const lfhPositions: number[] = []
  for (let i = 0; i < len - 4; i++) {
    if (view.getUint32(i, true) === 0x04034b50) {
      lfhPositions.push(i)
    }
  }

  for (const lfh of lfhPositions) {
    const nameLen = view.getUint16(lfh + 26, true)
    const extraLen = view.getUint16(lfh + 28, true)
    const compSize = view.getUint32(lfh + 20, true)
    const dataStart = lfh + 30 + nameLen + extraLen

    const name = new TextDecoder().decode(buf.slice(lfh + 30, lfh + 30 + nameLen))
    const fileData = buf.slice(dataStart, dataStart + compSize)
    result[name] = new TextDecoder().decode(fileData)
  }

  return result
}

// ── export3MFColored ─────────────────────────────────────────────────────────

describe('export3MFColored', () => {
  it('exports two boxes with different colors as 2 objects + 2 materials + 2 build items', () => {
    const nodes: Record<string, any> = {}
    const a = makeBox('a', [10, 10, 10], '#e8562a')
    const b = makeBox('b', [5, 5, 5], '#18b69e')
    nodes[a.id] = a
    nodes[b.id] = b

    const doc = makeDoc(nodes, ['a', 'b'])
    const data = export3MFColored(doc)

    // Must be a valid ZIP.
    expect(data[0]).toBe(0x50) // PK
    expect(data[1]).toBe(0x4b)

    // Parse the ZIP.
    const files = readZipText(data)
    expect(files['3D/3dmodel.model']).toBeDefined()

    const xml = files['3D/3dmodel.model']!

    // Should have 2 objects.
    const objectMatches = xml.match(/<object id="\d+"/g)
    expect(objectMatches).not.toBeNull()
    expect(objectMatches!.length).toBe(2)

    // Should have 2 base materials with correct displaycolors.
    const baseMatches = xml.match(/<base name="[^"]+" displaycolor="#[0-9a-fA-F]{8}"/g)
    expect(baseMatches).not.toBeNull()
    expect(baseMatches!.length).toBe(2)

    // Verify the displaycolor values match the input colors.
    const colors = baseMatches!.map((m) => {
      const match = m.match(/displaycolor="#([0-9a-fA-F]{8})"/)
      return match ? match[1] : ''
    })
    expect(colors).toContain('e8562aff')
    expect(colors).toContain('18b69eff')

    // Should have 2 build items.
    const itemMatches = xml.match(/<item objectid="\d+"/g)
    expect(itemMatches).not.toBeNull()
    expect(itemMatches!.length).toBe(2)

    // Objects reference the basematerials group (id 1) by pid; ids are unique and ≥ 1.
    expect(xml).toContain('<basematerials id="1">')
    expect(xml.match(/<object id="(\d+)"[^>]*pid="1"/g)!.length).toBe(2)

    // Unit must be millimeter.
    expect(xml).toContain('unit="millimeter"')
  })

  it('each object has vertices (triangle count > 0)', () => {
    const nodes: Record<string, any> = {}
    const a = makeBox('a', [10, 10, 10], '#e8562a')
    const b = makeBox('b', [5, 5, 5], '#18b69e')
    nodes[a.id] = a
    nodes[b.id] = b

    const doc = makeDoc(nodes, ['a', 'b'])
    const data = export3MFColored(doc)
    const files = readZipText(data)
    const xml = files['3D/3dmodel.model']!

    // Each object should have triangles.
    const objectBlocks = xml.match(/<object id="\d+"[^>]*>.*?<\/object>/gs)
    expect(objectBlocks).not.toBeNull()
    expect(objectBlocks!.length).toBe(2)

    for (const block of objectBlocks!) {
      const triCount = (block.match(/<triangle/g) || []).length
      expect(triCount).toBeGreaterThan(0)
    }
  })

  it('skips hole and hidden nodes', () => {
    const nodes: Record<string, any> = {}
    const a = makeBox('a', [10, 10, 10], '#e8562a')
    const b = makeBox('b', [5, 5, 5], '#18b69e', { hole: true })
    const c = makeBox('c', [5, 5, 5], '#2d6cdf', { hidden: true })
    nodes[a.id] = a
    nodes[b.id] = b
    nodes[c.id] = c

    const doc = makeDoc(nodes, ['a', 'b', 'c'])
    const data = export3MFColored(doc)
    const files = readZipText(data)
    const xml = files['3D/3dmodel.model']!

    const objectMatches = xml.match(/<object id="\d+"/g)
    expect(objectMatches!.length).toBe(1)
    expect(xml).toContain('name="a"')
  })

  it('exports group as single object with group color', () => {
    const nodes: Record<string, any> = {}
    const a = makeBox('a', [10, 10, 10], '#e8562a')
    const g = makeGroup('g', ['a'], '#8b5cf6')
    nodes[a.id] = a
    nodes[g.id] = g

    const doc = makeDoc(nodes, ['g'])
    const data = export3MFColored(doc)
    const files = readZipText(data)
    const xml = files['3D/3dmodel.model']!

    const objectMatches = xml.match(/<object id="\d+"/g)
    expect(objectMatches!.length).toBe(1)
    expect(xml).toContain('name="g"')
  })

  it('throws when no visible parts', () => {
    const nodes: Record<string, any> = {}
    const a = makeBox('a', [10, 10, 10], '#e8562a', { hidden: true })
    nodes[a.id] = a
    const doc = makeDoc(nodes, ['a'])
    expect(() => export3MFColored(doc)).toThrow('No visible parts')
  })

  it('exports only selected ids when ids passed', () => {
    const nodes: Record<string, any> = {}
    const a = makeBox('a', [10, 10, 10], '#e8562a')
    const b = makeBox('b', [5, 5, 5], '#18b69e')
    nodes[a.id] = a
    nodes[b.id] = b

    const doc = makeDoc(nodes, ['a', 'b'])
    const data = export3MFColored(doc, ['a'])
    const files = readZipText(data)
    const xml = files['3D/3dmodel.model']!

    const objectMatches = xml.match(/<object id="\d+"/g)
    expect(objectMatches!.length).toBe(1)
    expect(xml).toContain('name="a"')
  })
})

// ── exportOBJWithMTL ─────────────────────────────────────────────────────────

describe('exportOBJWithMTL', () => {
  it('produces obj and mtl strings with material lines', () => {
    const nodes: Record<string, any> = {}
    const a = makeBox('a', [10, 10, 10], '#e8562a')
    const b = makeBox('b', [5, 5, 5], '#18b69e')
    nodes[a.id] = a
    nodes[b.id] = b

    const doc = makeDoc(nodes, ['a', 'b'])
    const { obj, mtl } = exportOBJWithMTL(doc)

    // MTL should have newmtl and Kd lines.
    expect(mtl).toContain('newmtl')
    expect(mtl).toContain('Kd ')

    // OBJ should have o (object) and usemtl lines.
    expect(obj).toContain('o ')
    expect(obj).toContain('usemtl')

    // Should have vertex and face lines.
    expect(obj).toContain('v ')
    expect(obj).toContain('f ')
  })

  it('material Kd values match input colors', () => {
    const nodes: Record<string, any> = {}
    const a = makeBox('a', [10, 10, 10], '#e8562a')
    nodes[a.id] = a

    const doc = makeDoc(nodes, ['a'])
    const { mtl } = exportOBJWithMTL(doc)

    // #e8562a → R=0.9098, G=0.3373, B=0.1647
    expect(mtl).toContain('Kd')
    // The R value should be close to 232/255 = 0.9098
    const kdMatch = mtl.match(/Kd ([\d.]+) ([\d.]+) ([\d.]+)/)
    expect(kdMatch).not.toBeNull()
    expect(parseFloat(kdMatch![1])).toBeCloseTo(232 / 255, 2)
    expect(parseFloat(kdMatch![2])).toBeCloseTo(86 / 255, 2)
    expect(parseFloat(kdMatch![3])).toBeCloseTo(42 / 255, 2)
  })

  it('one o/usemtl group per visible node', () => {
    const nodes: Record<string, any> = {}
    const a = makeBox('a', [10, 10, 10], '#e8562a')
    const b = makeBox('b', [5, 5, 5], '#18b69e')
    nodes[a.id] = a
    nodes[b.id] = b

    const doc = makeDoc(nodes, ['a', 'b'])
    const { obj } = exportOBJWithMTL(doc)

    const oMatches = obj.match(/^o /gm)
    expect(oMatches!.length).toBe(2)

    const usemtlMatches = obj.match(/^usemtl /gm)
    expect(usemtlMatches!.length).toBe(2)
  })

  it('skips hole and hidden nodes', () => {
    const nodes: Record<string, any> = {}
    const a = makeBox('a', [10, 10, 10], '#e8562a')
    const b = makeBox('b', [5, 5, 5], '#18b69e', { hole: true })
    nodes[a.id] = a
    nodes[b.id] = b

    const doc = makeDoc(nodes, ['a', 'b'])
    const { obj } = exportOBJWithMTL(doc)

    const oMatches = obj.match(/^o /gm)
    expect(oMatches!.length).toBe(1)
  })

  it('throws when no visible parts', () => {
    const nodes: Record<string, any> = {}
    const a = makeBox('a', [10, 10, 10], '#e8562a', { hidden: true })
    nodes[a.id] = a
    const doc = makeDoc(nodes, ['a'])
    expect(() => exportOBJWithMTL(doc)).toThrow('No visible parts')
  })
})

// ── exportDoc integration ────────────────────────────────────────────────────

describe('exportDoc 3mf-color + obj-mtl-zip', () => {
  it('exports 3mf-color format', async () => {
    const nodes: Record<string, any> = {}
    const a = makeBox('a', [10, 10, 10], '#e8562a')
    nodes[a.id] = a
    const doc = makeDoc(nodes, ['a'])

    const result = await exportDoc(doc, '3mf-color')
    expect(result.filename).toBe('test-colored.3mf')
    expect(result.mime).toBe('model/3mf')
    const data = result.data as Uint8Array
    expect(data[0]).toBe(0x50) // PK
  })

  it('exports obj-mtl-zip format', async () => {
    const nodes: Record<string, any> = {}
    const a = makeBox('a', [10, 10, 10], '#e8562a')
    nodes[a.id] = a
    const doc = makeDoc(nodes, ['a'])

    const result = await exportDoc(doc, 'obj-mtl-zip')
    expect(result.filename).toBe('test-colored.zip')
    expect(result.mime).toBe('application/zip')
    const data = new Uint8Array(result.data as ArrayBuffer)
    expect(data[0]).toBe(0x50) // PK
  })
})
