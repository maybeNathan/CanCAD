// BoolForge — exportDoc tests.
import { describe, it, expect, beforeEach } from 'vitest'
import { emptyDoc, type Doc, type GroupNode, type ShapeNode } from '../src/model/types'
import { exportPartsZip, collectParts, buildZip, crc32 } from '../src/io/exportDoc'
import { initKernel } from '../src/geometry/kernel'

beforeEach(async () => {
  const Module = (await import('manifold-3d')).default
  const wasm = await Module()
  await wasm.setup()
  initKernel(wasm)
})

// ── helpers ──────────────────────────────────────────────────────────────────

function shape(
  id: string,
  kind: string = 'box',
  size: [number, number, number] = [10, 10, 10],
  opts: Partial<{
    parentId: string | null
    position: [number, number, number]
    rotation: [number, number, number]
    hole: boolean
    hidden: boolean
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
    hidden: opts.hidden ?? false,
    locked: false,
  }
}

function groupNode(
  id: string,
  children: string[],
  opts: Partial<{
    parentId: string | null
    position: [number, number, number]
    rotation: [number, number, number]
    name: string
  }> = {},
): GroupNode {
  return {
    id,
    name: opts.name ?? id,
    parentId: opts.parentId ?? null,
    type: 'group',
    children,
    transform: {
      position: opts.position ?? [0, 0, 0],
      rotation: opts.rotation ?? [0, 0, 0],
    },
    color: '#fff',
    hole: false,
    hidden: false,
    locked: false,
  }
}

function makeDoc(nodes: any[], rootOrder: string[]): Doc {
  const nodesRec: Record<string, any> = {}
  for (const n of nodes) nodesRec[n.id] = n
  return {
    version: 2,
    name: 'test-export',
    nodes: nodesRec,
    rootOrder,
    assets: {},
    settings: { gridStep: 1, rotateStep: 15, snapEnabled: true, workplaneSize: [200, 200] },
  }
}

// ── collectParts ─────────────────────────────────────────────────────────────

describe('collectParts', () => {
  it('includes top-level non-hole non-hidden shapes', () => {
    const doc = makeDoc(
      [shape('a'), shape('b', 'box', [5, 5, 5], { hole: true }), shape('c', 'box', [5, 5, 5], { hidden: true })],
      ['a', 'b', 'c'],
    )
    const parts = collectParts(doc)
    // 'b' is hole, 'c' is hidden → only 'a'
    expect(parts.map((p) => p.name).sort()).toEqual(['a'])
  })

  it('includes top-level groups', () => {
    const g = groupNode('g', ['c1'])
    const doc = makeDoc([g, shape('c1', 'box', [2, 2, 2], { parentId: 'g' })], ['g'])
    const parts = collectParts(doc)
    expect(parts.length).toBe(1)
    expect(parts[0].name).toBe('g')
  })
})

// ── buildZip / crc32 ─────────────────────────────────────────────────────────

describe('crc32', () => {
  it('computes correct CRC32 for known data', () => {
    // CRC32 of "123456789" = 0xCBF43926 (3421780262)
    const data = new TextEncoder().encode('123456789')
    expect(crc32(data)).toBe(0xcbf43926)
  })

  it('CRC32 of empty data is 0', () => {
    expect(crc32(new Uint8Array(0))).toBe(0)
  })
})

describe('buildZip', () => {
  it('creates a valid zip with two files', () => {
    const files = [
      { name: 'a.stl', data: new Uint8Array([1, 2, 3]) },
      { name: 'b.stl', data: new Uint8Array([4, 5, 6]) },
    ]
    const zip = buildZip(files)
    // ZIP must start with PK signature
    expect(zip[0]).toBe(0x50) // 'P'
    expect(zip[1]).toBe(0x4b) // 'K'
    // Should be larger than the sum of file data
    expect(zip.length).toBeGreaterThan(6)
  })

  it('single-file zip is valid', () => {
    const files = [{ name: 'only.stl', data: new Uint8Array([42]) }]
    const zip = buildZip(files)
    expect(zip[0]).toBe(0x50)
    expect(zip[1]).toBe(0x4b)
  })
})

// ── exportPartsZip ───────────────────────────────────────────────────────────

describe('exportPartsZip', () => {
  it('throws when no parts to export', async () => {
    const doc = makeDoc([], ['a'])
    await expect(exportPartsZip(doc)).rejects.toThrow('No parts to export')
  })

  it('throws when all parts have empty geometry', async () => {
    // An empty doc has no shapes, so all rootOrder entries would be missing
    const doc = makeDoc([], ['missing'])
    await expect(exportPartsZip(doc)).rejects.toThrow()
  })

  it('produces a zip for a single shape', async () => {
    const doc = makeDoc([shape('a', 'box', [10, 10, 10])], ['a'])
    const result = await exportPartsZip(doc, 'stl')
    expect(result.filename).toBe('test-export_parts.zip')
    expect(result.mime).toBe('application/zip')
    expect(result.data instanceof ArrayBuffer).toBe(true)
    const zip = new Uint8Array(result.data as ArrayBuffer)
    expect(zip[0]).toBe(0x50) // PK
  })
})
