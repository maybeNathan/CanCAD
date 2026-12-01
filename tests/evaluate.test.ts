import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import * as THREE from 'three'
import { initKernel } from '../src/geometry/kernel'
import {
  nodeLocalMatrix,
  nodeWorldMatrix,
  toManifoldMat,
  evaluateLocal,
  evaluateWorld,
  worldBBox,
  exportManifold,
  clearEvalCache,
} from '../src/geometry/evaluate'
import type { Doc, DocNode, GroupNode, ShapeNode } from '../src/model/types'

let wasm: any

beforeAll(async () => {
  wasm = await initKernel()
})

beforeEach(() => {
  clearEvalCache()
})

// ---------- doc-building helpers (no dependency on src/model/ops.ts) ----------

function shape(
  id: string,
  kind: string,
  size: [number, number, number],
  opts: Partial<{ parentId: string | null; hole: boolean; hidden: boolean; position: [number, number, number]; rotation: [number, number, number]; params: Record<string, any> }> = {},
): ShapeNode {
  return {
    id,
    name: id,
    parentId: opts.parentId ?? null,
    type: 'shape',
    kind: kind as any,
    size,
    params: opts.params ?? {},
    color: '#e8562a',
    hole: opts.hole ?? false,
    hidden: opts.hidden ?? false,
    locked: false,
    transform: {
      position: opts.position ?? [0, 0, 0],
      rotation: opts.rotation ?? [0, 0, 0],
    },
  }
}

function group(id: string, children: string[], opts: Partial<{ parentId: string | null; hidden: boolean; hole: boolean; position: [number, number, number]; rotation: [number, number, number] }> = {}): GroupNode {
  return {
    id,
    name: id,
    parentId: opts.parentId ?? null,
    type: 'group',
    children,
    color: '#888888',
    hole: opts.hole ?? false,
    hidden: opts.hidden ?? false,
    locked: false,
    transform: {
      position: opts.position ?? [0, 0, 0],
      rotation: opts.rotation ?? [0, 0, 0],
    },
  }
}

function makeDoc(nodes: Record<string, DocNode>, rootOrder?: string[]): Doc {
  const order = rootOrder ?? Object.keys(nodes).filter((id) => nodes[id].parentId === null)
  return { version: 2, name: 'test', nodes, rootOrder: order, assets: {}, settings: { gridStep: 1, rotateStep: 15, snapEnabled: true, workplaneSize: [200, 200] } }
}

function node(id: string): DocNode {
  return {
    id,
    name: id,
    parentId: null,
    type: 'shape',
    kind: 'box',
    size: [20, 20, 20],
    params: {},
    color: '#e8562a',
    hole: false,
    hidden: false,
    locked: false,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
  }
}

// ---------- matrix helpers ----------

describe('matrix helpers', () => {
  it('toManifoldMat: translate matches manifold translate', () => {
    const m4 = new THREE.Matrix4().makeTranslation(7, -3, 5)
    const box = wasm.Manifold.cube([10, 10, 10], true).translate([0, 0, 5])
    const viaMat = box.transform(toManifoldMat(m4))
    const viaTranslate = box.translate([7, -3, 5])
    const a = viaMat.boundingBox()
    const b = viaTranslate.boundingBox()
    expect(a.min[0]).toBeCloseTo(b.min[0], 6)
    expect(a.max[1]).toBeCloseTo(b.max[1], 6)
    expect(a.max[2]).toBeCloseTo(b.max[2], 6)
  })

  it('toManifoldMat: 90° Z rotation matches THREE Euler XYZ', () => {
    const n = node('n')
    n.transform.position = [0, 0, 0]
    n.transform.rotation = [0, 0, 90]
    const m = nodeLocalMatrix(n)
    const box = wasm.Manifold.cube([10, 4, 10], true).translate([0, 0, 5])
    const rotated = box.transform(toManifoldMat(m))
    const bb = rotated.boundingBox()
    // X extent becomes the old Y extent (4) and vice versa.
    expect(bb.max[0] - bb.min[0]).toBeCloseTo(4, 3)
    expect(bb.max[1] - bb.min[1]).toBeCloseTo(10, 3)
    expect(bb.max[2] - bb.min[2]).toBeCloseTo(10, 3)
    // Check orientation: point (1, 0, 0) should go to (0, 1, 0).
    const p = new THREE.Vector3(1, 0, 0).applyMatrix4(m)
    expect(p.x).toBeCloseTo(0, 6)
    expect(p.y).toBeCloseTo(1, 6)
  })

  it('nodeWorldMatrix composes parent × local', () => {
    const parent = shape('p', 'box', [10, 10, 10], { position: [10, 0, 0], rotation: [0, 0, 90] })
    const child = shape('c', 'box', [10, 10, 10], { parentId: 'p', position: [5, 0, 0] })
    const doc = makeDoc({ p: parent, c: child }, ['p'])
    // Parent rotates child's local +X (5,0,0) to world (0, 5, 0); parent at (10,0,0).
    const childWorld = new THREE.Vector3(0, 0, 0).applyMatrix4(nodeWorldMatrix(doc, 'c'))
    expect(childWorld.x).toBeCloseTo(10, 6)
    expect(childWorld.y).toBeCloseTo(5, 6)
    expect(childWorld.z).toBeCloseTo(0, 6)
  })
})

// ---------- groups and holes ----------

describe('groups and holes', () => {
  function boxCylDoc() {
    const box = shape('box', 'box', [20, 20, 20])
    const cyl = shape('cyl', 'cylinder', [10, 10, 30], { hole: true })
    return makeDoc({ box, cyl, g: group('g', ['box', 'cyl']) }, ['g'])
  }

  it('box − hole cylinder cuts volume', () => {
    const doc = boxCylDoc()
    const m = evaluateLocal(doc, 'g')
    const vol = m.volume()
    expect(vol).toBeLessThan(8000)
    expect(vol).toBeGreaterThan(8000 - Math.PI * 25 * 20 - 1)
  })

  it('nested group evaluates with composed transforms', () => {
    const box = shape('box', 'box', [10, 10, 10], { parentId: 'inner', position: [10, 0, 0] })
    const inner = group('inner', ['box'], { parentId: 'outer', position: [0, 10, 0] })
    const outer = group('outer', ['inner'])
    const doc = makeDoc({ box, inner, outer }, ['outer'])
    const bb = worldBBox(doc, 'outer')
    // Box centered at (0,0,5) → inner moves to (10,10,5) → outer identity.
    expect(bb.min[0]).toBeCloseTo(5, 3)
    expect(bb.max[0]).toBeCloseTo(15, 3)
    expect(bb.min[1]).toBeCloseTo(5, 3)
    expect(bb.max[1]).toBeCloseTo(15, 3)
    expect(bb.max[2]).toBeCloseTo(10, 3)
  })

  it('group rotated 90° about Z moves child bbox', () => {
    const box = shape('box', 'box', [20, 10, 5], { parentId: 'g', position: [10, 0, 0] })
    const g = group('g', ['box'], { rotation: [0, 0, 90] })
    const doc = makeDoc({ box, g }, ['g'])
    const bb = worldBBox(doc, 'g')
    // Child center (10,0,2.5) rotated 90° about Z → (0,10,2.5). Extents swap in XY.
    // Box spans X [0,20], Y [-5,5] → after rotation X [-5,5], Y [0,20].
    expect(bb.min[0]).toBeCloseTo(-5, 3)
    expect(bb.max[0]).toBeCloseTo(5, 3)
    expect(bb.min[1]).toBeCloseTo(0, 3)
    expect(bb.max[1]).toBeCloseTo(20, 3)
    expect(bb.min[2]).toBeCloseTo(0, 3)
    expect(bb.max[2]).toBeCloseTo(5, 3)
  })

  it('hidden child is ignored', () => {
    const box = shape('box', 'box', [20, 20, 20])
    const hidden = shape('hidden', 'box', [20, 20, 20], { hidden: true, position: [100, 0, 0] })
    const g = group('g', ['box', 'hidden'])
    const doc = makeDoc({ box, hidden, g }, ['g'])
    const bb = worldBBox(doc, 'g')
    expect(bb.min[0]).toBeCloseTo(-10, 3)
    expect(bb.max[0]).toBeCloseTo(10, 3)
    expect(bb.max[2]).toBeCloseTo(20, 3)
  })

  it('empty group → empty manifold', () => {
    const g = group('g', [])
    const doc = makeDoc({ g }, ['g'])
    const m = evaluateLocal(doc, 'g')
    expect(m.isEmpty()).toBe(true)
  })
})

// ---------- world space, bbox, export ----------

describe('world space and export', () => {
  it('worldBBox reflects world position', () => {
    const box = shape('box', 'box', [20, 10, 5], { position: [50, -20, 10] })
    const doc = makeDoc({ box }, ['box'])
    const bb = worldBBox(doc, 'box')
    expect(bb.min[0]).toBeCloseTo(40, 3)
    expect(bb.max[0]).toBeCloseTo(60, 3)
    expect(bb.min[1]).toBeCloseTo(-25, 3)
    expect(bb.max[1]).toBeCloseTo(-15, 3)
    expect(bb.min[2]).toBeCloseTo(10, 3)
    expect(bb.max[2]).toBeCloseTo(15, 3)
  })

  it('worldBBox of empty node is its position', () => {
    const g = group('g', [], { position: [3, 4, 5] })
    const doc = makeDoc({ g }, ['g'])
    const bb = worldBBox(doc, 'g')
    expect(bb.min).toEqual([3, 4, 5])
    expect(bb.max).toEqual([3, 4, 5])
  })

  it('exportManifold defaults to top-level non-hole nodes and excludes holes', () => {
    const a = shape('a', 'box', [10, 10, 10], { position: [0, 0, 0] })
    const b = shape('b', 'box', [10, 10, 10], { hole: true, position: [50, 0, 0] })
    const hidden = shape('h', 'box', [10, 10, 10], { hidden: true, position: [-50, 0, 0] })
    const doc = makeDoc({ a, b, hidden }, ['a', 'b', 'h'])
    const m = exportManifold(doc)
    const bb = m.boundingBox()
    expect(bb.min[0]).toBeCloseTo(-5, 3)
    expect(bb.max[0]).toBeCloseTo(5, 3)
    expect(m.volume()).toBeCloseTo(1000, 1)
  })

  it('exportManifold with explicit ids', () => {
    const a = shape('a', 'box', [10, 10, 10], { position: [0, 0, 0] })
    const b = shape('b', 'box', [10, 10, 10], { position: [30, 0, 0] })
    const doc = makeDoc({ a, b }, ['a', 'b'])
    const m = exportManifold(doc, ['b'])
    expect(m.volume()).toBeCloseTo(1000, 1)
    expect(m.boundingBox().min[0]).toBeCloseTo(25, 3)
  })
})

// ---------- caching ----------

describe('cache', () => {
  it('returns the same object when unchanged, rebuilds when a param changes', () => {
    const box = shape('box', 'box', [20, 20, 20], { params: { radius: 0 } })
    const doc1 = makeDoc({ box }, ['box'])
    const m1 = evaluateLocal(doc1, 'box')
    const m2 = evaluateLocal(doc1, 'box')
    expect(m2).toBe(m1)

    // Mutate the node in place (new object identity, same id/hash content).
    box.size = [30, 30, 30]
    const doc2 = makeDoc({ box }, ['box'])
    const m3 = evaluateLocal(doc2, 'box')
    expect(m3).not.toBe(m1)
    expect(m3.boundingBox().max[0]).toBeCloseTo(15, 3)
    expect(m3.boundingBox().max[2]).toBeCloseTo(30, 3)
  })
})
