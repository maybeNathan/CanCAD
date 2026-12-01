// BoolForge performance benchmarks — honest timings.
// manifold-3d evaluates lazily, so every benchmark forces the result by calling
// .volume() on what evaluateWorld returns, then .delete() it.
// Prints a table with timings and asserts generous upper bounds.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import { clearEvalCache, evaluateWorld, worldBBox, evalCacheStats } from '../src/geometry/evaluate'
import {
  updateNode as opUpdateNode,
  duplicateNodes,
  groupNodes,
  setHole,
} from '../src/model/ops'
import type { Doc, DocNode, GroupNode, ShapeNode } from '../src/model/types'

let wasm: any

beforeAll(async () => {
  wasm = await initKernel()
})

beforeEach(() => {
  clearEvalCache()
})

// ── helpers ──────────────────────────────────────────────────────────────────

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
  return { version: 2, name: 'bench', nodes, rootOrder: order, assets: {}, settings: { gridStep: 1, rotateStep: 15, snapEnabled: true, workplaneSize: [200, 200] } }
}

/** Run `fn` n times, return [meanMs, totalMs]. */
function bench(fn: () => void, n: number): [number, number] {
  // warmup
  fn()
  const times: number[] = []
  for (let i = 0; i < n; i++) {
    const t0 = performance.now()
    fn()
    times.push(performance.now() - t0)
  }
  const mean = times.reduce((a, b) => a + b, 0) / n
  return [mean, times.reduce((a, b) => a + b, 0)]
}

/** Evaluate a node and force manifold evaluation by calling .volume(). */
function evaluateAndForce(doc: Doc, id: string): void {
  const m = evaluateWorld(doc, id)
  try {
    m.volume()
  } finally {
    m.delete()
  }
}

// ── scenario A: 150 top-level shapes ─────────────────────────────────────────

describe('perf: 150 top-level shapes', () => {
  let doc: Doc
  const ids: string[] = []

  beforeAll(() => {
    const nodes: Record<string, DocNode> = {}
    const kinds: ShapeNode['kind'][] = ['box', 'cylinder', 'sphere']
    for (let i = 0; i < 150; i++) {
      const id = `n${i}`
      const kind = kinds[i % kinds.length]
      const s = 10 + (i % 20)
      nodes[id] = shape(id, kind, [s, s, s], { position: [(i % 15) * 25, Math.floor(i / 15) * 25, 0] })
      ids.push(id)
    }
    doc = makeDoc(nodes, ids)
  })

  it('cold evaluateWorld for all 150 nodes', () => {
    clearEvalCache()
    const [mean, total] = bench(() => {
      for (const id of ids) evaluateAndForce(doc, id)
    }, 1)
    console.log(`  cold 150 evaluateWorld: ${total.toFixed(1)} ms total, ${mean.toFixed(2)} ms avg`)
    expect(total).toBeLessThan(5000) // generous: 5 s for 150 shapes
  })

  it('warm evaluateWorld after changing one node', () => {
    // Mutate one node (new doc copy simulates ops.ts)
    const n = shape('n0', 'box', [12, 12, 12], { position: [25, 0, 0] })
    const warmDoc = makeDoc({ ...doc.nodes, n0: n }, ids)
    clearEvalCache()
    // First cold eval of n0
    evaluateAndForce(warmDoc, 'n0')
    // Now re-evaluate — should hit cache
    const [mean] = bench(() => evaluateAndForce(warmDoc, 'n0'), 100)
    console.log(`  warm single evaluateWorld: ${mean.toFixed(3)} ms avg`)
    expect(mean).toBeLessThan(5) // < 5 ms for cached hit
  })
})

// ── scenario B: pegboard 200×200 plate + 100 holes ──────────────────────────

describe('perf: pegboard (plate + 100 holes)', () => {
  let plateId: string
  let holeIds: string[]
  let groupId: string
  let doc: Doc

  beforeAll(() => {
    const nodes: Record<string, DocNode> = {}
    holeIds = []
    // Plate
    plateId = 'plate'
    nodes[plateId] = shape(plateId, 'box', [200, 200, 4])

    // 100 hole cylinders
    for (let i = 0; i < 100; i++) {
      const id = `hole${i}`
      const x = -90 + (i % 10) * 20
      const y = -90 + Math.floor(i / 10) * 20
      nodes[id] = shape(id, 'cylinder', [4, 4, 10], { hole: true, position: [x, y, 0] })
      holeIds.push(id)
    }

    groupId = 'pegboard'
    const children = [plateId, ...holeIds]
    nodes[groupId] = group(groupId, children)
    doc = makeDoc(nodes, [groupId])
  })

  it('cold evaluateWorld(group)', () => {
    clearEvalCache()
    const [mean, total] = bench(() => evaluateAndForce(doc, groupId), 1)
    console.log(`  cold pegboard: ${total.toFixed(1)} ms`)
    expect(total).toBeLessThan(10000) // generous: 10 s
  })

  it('warm: move ONE hole by 1 mm and re-evaluate', () => {
    // Create a new doc where hole0 moved by 1 mm in X
    const moved = shape(holeIds[0], 'cylinder', [4, 4, 10], {
      hole: true,
      position: [(-90 + 1), -90, 0],
    })
    const warmDoc = makeDoc({ ...doc.nodes, [holeIds[0]]: moved }, [groupId])
    // Cold first
    evaluateAndForce(warmDoc, groupId)
    // Now warm: move the hole again by another 1 mm
    const moved2 = shape(holeIds[0], 'cylinder', [4, 4, 10], {
      hole: true,
      position: [(-90 + 2), -90, 0],
    })
    const warmDoc2 = makeDoc({ ...warmDoc.nodes, [holeIds[0]]: moved2 }, [groupId])
    const [mean] = bench(() => evaluateAndForce(warmDoc2, groupId), 10)
    console.log(`  warm pegboard (1 hole moved): ${mean.toFixed(3)} ms avg`)
    // Without per-child transform cache this rebuilds all 100 child geometries.
    // With it, only the moved hole's transform changes.
    expect(mean).toBeLessThan(50) // generous upper bound
  })
})

// ── scenario C: nested groups 4 levels, 5 children each = 625 leaves ────────

describe('perf: nested groups 4 deep × 5', () => {
  let rootId: string
  let doc: Doc

  function buildTree(depth: number, parentId: string, prefix: string): string {
    if (depth === 0) {
      const id = `${prefix}_${depth}`
      doc.nodes[id] = shape(id, 'box', [5, 5, 5])
      doc.nodes[parentId].children.push(id)
      return id
    }
    const id = `${prefix}_${depth}`
    const g = group(id, [])
    doc.nodes[id] = g
    doc.nodes[parentId].children.push(id)
    for (let c = 0; c < 5; c++) {
      buildTree(depth - 1, id, `${prefix}_c${c}`)
    }
    return id
  }

  beforeAll(() => {
    doc = makeDoc({}, [])
    rootId = 'root'
    doc.nodes[rootId] = group(rootId, [])
    for (let c = 0; c < 5; c++) {
      buildTree(3, rootId, `branch_${c}`)
    }
    doc.rootOrder = [rootId]
  })

  it('cold evaluateWorld(root)', () => {
    clearEvalCache()
    const [mean, total] = bench(() => evaluateAndForce(doc, rootId), 1)
    console.log(`  cold 625-leaf nested: ${total.toFixed(1)} ms`)
    expect(total).toBeLessThan(15000) // generous: 15 s
  })

  it('warm: change leaf position', () => {
    // Find a leaf (depth-0 node)
    const leafId = Object.keys(doc.nodes).find((id) => doc.nodes[id].type === 'shape')!
    const leaf = shape(leafId, 'box', [5, 5, 5], { position: [100, 0, 0] })
    const warmDoc = makeDoc({ ...doc.nodes, [leafId]: leaf }, [rootId])
    evaluateAndForce(warmDoc, rootId) // cold
    const [mean] = bench(() => evaluateAndForce(warmDoc, rootId), 10)
    console.log(`  warm 625-leaf (1 leaf moved): ${mean.toFixed(3)} ms avg`)
    expect(mean).toBeLessThan(100)
  })
})

// ── scenario D: drag simulation — 60 consecutive position updates ────────────

describe('perf: drag simulation (60 updates)', () => {
  let doc: Doc
  const ids: string[] = []
  let targetId: string

  beforeAll(() => {
    const nodes: Record<string, DocNode> = {}
    for (let i = 0; i < 150; i++) {
      const id = `drag${i}`
      const kind = (['box', 'cylinder', 'sphere'] as const)[i % 3]
      const s = 10 + (i % 20)
      nodes[id] = shape(id, kind, [s, s, s], { position: [(i % 15) * 25, Math.floor(i / 15) * 25, 0] })
      ids.push(id)
    }
    targetId = 'drag0'
    doc = makeDoc(nodes, ids)
  })

  it('60 consecutive position updates, evaluateWorld each time', () => {
    let totalMs = 0
    for (let step = 0; step < 60; step++) {
      const newDoc = makeDoc(
        { ...doc.nodes, [targetId]: shape(targetId, 'box', [30, 30, 20], { position: [step * 2, 0, 0] }) },
        ids,
      )
      const t0 = performance.now()
      evaluateAndForce(newDoc, targetId)
      totalMs += performance.now() - t0
    }
    const avg = totalMs / 60
    console.log(`  drag 60 updates: total ${totalMs.toFixed(1)} ms, avg ${avg.toFixed(3)} ms`)
    expect(avg).toBeLessThan(4) // must average < 4 ms per update
  })
})

// ── memory: cache stays bounded after repeated warm updates ──────────────────

describe('memory: cache bounded after repeated updates', () => {
  let plateId: string
  let holeIds: string[]
  let groupId: string
  let doc: Doc

  beforeAll(() => {
    const nodes: Record<string, DocNode> = {}
    holeIds = []
    plateId = 'plate'
    nodes[plateId] = shape(plateId, 'box', [200, 200, 4])
    for (let i = 0; i < 100; i++) {
      const id = `hole${i}`
      const x = -90 + (i % 10) * 20
      const y = -90 + Math.floor(i / 10) * 20
      nodes[id] = shape(id, 'cylinder', [4, 4, 10], { hole: true, position: [x, y, 0] })
      holeIds.push(id)
    }
    groupId = 'pegboard'
    const children = [plateId, ...holeIds]
    nodes[groupId] = group(groupId, children)
    doc = makeDoc(nodes, [groupId])
  })

  it('200 warm updates keep cache bounded', () => {
    clearEvalCache()
    // First cold eval
    evaluateAndForce(doc, groupId)
    let cacheSize = evalCacheStats().entries
    console.log(`  initial cache entries: ${cacheSize}`)

    // 200 warm updates: each time move hole0 by 1 mm
    for (let step = 0; step < 200; step++) {
      const moved = shape(holeIds[0], 'cylinder', [4, 4, 10], {
        hole: true,
        position: [(-90 + step + 1), -90, 0],
      })
      const warmDoc = makeDoc({ ...doc.nodes, [holeIds[0]]: moved }, [groupId])
      evaluateAndForce(warmDoc, groupId)
    }
    cacheSize = evalCacheStats().entries
    console.log(`  cache after 200 warm updates: ${cacheSize} entries`)
    // Cache should be bounded: ~1 group + 100 holes + 1 plate = ~102 entries max.
    // Allow some overhead from transform cache but not unbounded growth.
    expect(cacheSize).toBeLessThan(200)
  })
})

// ── identity preservation tests ──────────────────────────────────────────────

describe('ops identity preservation', () => {
  it('updateNode keeps unchanged nodes at the same identity', () => {
    const box1 = shape('box1', 'box', [20, 20, 20])
    const box2 = shape('box2', 'box', [10, 10, 10])
    const doc = makeDoc({ box1, box2 }, ['box1', 'box2'])

    const oldBox2 = doc.nodes.box2
    const newDoc = opUpdateNode(doc, 'box1', { transform: { position: [5, 0, 0] } })

    // box1 is a new object
    expect(newDoc.nodes.box1).not.toBe(box1)
    // box2 keeps its identity
    expect(newDoc.nodes.box2).toBe(oldBox2)
  })

  it('duplicateNodes keeps non-duplicated nodes at the same identity', () => {
    const box1 = shape('box1', 'box', [20, 20, 20])
    const box2 = shape('box2', 'box', [10, 10, 10])
    const doc = makeDoc({ box1, box2 }, ['box1', 'box2'])

    const oldBox2 = doc.nodes.box2
    const result = duplicateNodes(doc, ['box1'], [10, 0, 0])

    // box2 keeps its identity
    expect(result.doc.nodes.box2).toBe(oldBox2)
    // The duplicated box1 is a new object
    expect(result.doc.nodes[result.ids.box1]).not.toBe(box1)
  })

  it('groupNodes keeps non-grouped nodes at the same identity', () => {
    const box1 = shape('box1', 'box', [20, 20, 20])
    const box2 = shape('box2', 'box', [10, 10, 10])
    const box3 = shape('box3', 'box', [5, 5, 5])
    const doc = makeDoc({ box1, box2, box3 }, ['box1', 'box2', 'box3'])

    const oldBox3 = doc.nodes.box3
    const result = groupNodes(doc, ['box1', 'box2'])

    // box3 keeps its identity
    expect(result.doc.nodes.box3).toBe(oldBox3)
    // The new group is a new object
    expect(result.doc.nodes[result.id]).not.toBe(box1)
  })

  it('setHole keeps non-touched nodes at the same identity', () => {
    const box1 = shape('box1', 'box', [20, 20, 20])
    const box2 = shape('box2', 'box', [10, 10, 10])
    const doc = makeDoc({ box1, box2 }, ['box1', 'box2'])

    const oldBox2 = doc.nodes.box2
    const newDoc = setHole(doc, ['box1'], true)

    expect(newDoc.nodes.box2).toBe(oldBox2)
  })
})
