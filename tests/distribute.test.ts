// CanCAD v2 distributeNodes — evenly space 3+ nodes by centers or gaps.
// Pure-op math is tested with synthetic world bboxes; rotated boxes and groups
// are tested through worldBBox (manifold kernel) so the op participates via
// real world-space boxes.
import { describe, it, expect, beforeAll } from 'vitest'
import { emptyDoc, type Doc, type DocNode, type GroupNode, type ShapeNode, type Vec3 } from '../src/model/types'
import { distributeNodes, addShape } from '../src/model/ops'
import { initKernel } from '../src/geometry/kernel'
import { worldBBox, clearEvalCache } from '../src/geometry/evaluate'
import { useStore } from '../src/model/store'

// Ops round positions to 1e-9, so 1e-9 is the exact precision floor; allow a
// tiny rounding margin above it.
const EPS = 1e-8

function shape(
  id: string,
  kind: string = 'box',
  size: Vec3 = [10, 10, 10],
  opts: Partial<{ parentId: string | null; position: Vec3; rotation: Vec3 }> = {},
): ShapeNode {
  return {
    id,
    name: id,
    parentId: opts.parentId ?? null,
    type: 'shape',
    kind: kind as ShapeNode['kind'],
    size,
    params: {},
    transform: {
      position: opts.position ?? [0, 0, 0],
      rotation: opts.rotation ?? [0, 0, 0],
    },
    color: '#e8562a',
    hole: false,
    hidden: false,
    locked: false,
  }
}

function docWith(nodes: DocNode[], rootOrder: string[]): Doc {
  const nodesRec: Record<string, DocNode> = {}
  for (const n of nodes) nodesRec[n.id] = n
  return {
    version: 2,
    name: 'test',
    nodes: nodesRec,
    rootOrder,
    assets: {},
    settings: { gridStep: 1, rotateStep: 15, snapEnabled: true, workplaneSize: [200, 200] },
  }
}

// Axis-aligned box at position p with size s (centered footprint, base at z).
function bbOf(p: Vec3, s: Vec3): { min: Vec3; max: Vec3 } {
  return {
    min: [p[0] - s[0] / 2, p[1] - s[1] / 2, p[2]],
    max: [p[0] + s[0] / 2, p[1] + s[1] / 2, p[2] + s[2]],
  }
}

// 4 boxes of different widths at irregular x positions (centered on position[0]).
const POS_X: Record<string, Vec3> = { a: [0, 0, 0], b: [13, 0, 0], c: [50, 0, 0], d: [61, 0, 0] }
const SIZE_X: Record<string, Vec3> = { a: [4, 10, 10], b: [6, 10, 10], c: [8, 10, 10], d: [10, 10, 10] }

function docX(): Doc {
  return docWith(
    (['a', 'b', 'c', 'd'] as const).map((id) => shape(id, 'box', SIZE_X[id], { position: POS_X[id] })),
    ['a', 'b', 'c', 'd'],
  )
}

function bboxesX(): Record<string, { min: Vec3; max: Vec3 }> {
  return {
    a: bbOf(POS_X.a, SIZE_X.a),
    b: bbOf(POS_X.b, SIZE_X.b),
    c: bbOf(POS_X.c, SIZE_X.c),
    d: bbOf(POS_X.d, SIZE_X.d),
  }
}

describe('distributeNodes — centers', () => {
  it('evenly spaces centers; first and last stay put', () => {
    const doc = docX()
    const bboxes = bboxesX()
    const d = distributeNodes(doc, ['a', 'b', 'c', 'd'], 0, 'centers', bboxes)
    const centers = (['a', 'b', 'c', 'd'] as const).map((id) => (d.nodes[id].transform.position[0]))
    // First and last unchanged.
    expect(Math.abs(centers[0] - POS_X.a[0])).toBeLessThan(EPS)
    expect(Math.abs(centers[3] - POS_X.d[0])).toBeLessThan(EPS)
    // Even spacing: (61 - 0) / 3 = 20.333…
    const step = (61 - 0) / 3
    expect(Math.abs(centers[0] - 0)).toBeLessThan(EPS)
    expect(Math.abs(centers[1] - step)).toBeLessThan(EPS)
    expect(Math.abs(centers[2] - step * 2)).toBeLessThan(EPS)
    expect(Math.abs(centers[3] - step * 3)).toBeLessThan(EPS)
  })

  it('works on Y and Z', () => {
    const pos: Record<string, Vec3> = { a: [0, 0, 0], b: [0, 13, 0], c: [0, 50, 0], d: [0, 61, 0] }
    const doc = docWith(
      (['a', 'b', 'c', 'd'] as const).map((id) => shape(id, 'box', SIZE_X[id], { position: pos[id] })),
      ['a', 'b', 'c', 'd'],
    )
    const bboxes: Record<string, { min: Vec3; max: Vec3 }> = {}
    for (const id of ['a', 'b', 'c', 'd']) bboxes[id] = bbOf(pos[id], SIZE_X[id])

    const dy = distributeNodes(doc, ['a', 'b', 'c', 'd'], 1, 'centers', bboxes)
    const ys = (['a', 'b', 'c', 'd'] as const).map((id) => dy.nodes[id].transform.position[1])
    const stepY = 61 / 3
    expect(Math.abs(ys[1] - stepY)).toBeLessThan(EPS)
    expect(Math.abs(ys[2] - stepY * 2)).toBeLessThan(EPS)

    const posZ: Record<string, Vec3> = { a: [0, 0, 0], b: [0, 0, 13], c: [0, 0, 50], d: [0, 0, 61] }
    const docZ = docWith(
      (['a', 'b', 'c', 'd'] as const).map((id) => shape(id, 'box', SIZE_X[id], { position: posZ[id] })),
      ['a', 'b', 'c', 'd'],
    )
    const bbZ: Record<string, { min: Vec3; max: Vec3 }> = {}
    for (const id of ['a', 'b', 'c', 'd']) bbZ[id] = bbOf(posZ[id], SIZE_X[id])
    const dz = distributeNodes(docZ, ['a', 'b', 'c', 'd'], 2, 'centers', bbZ)
    const zs = (['a', 'b', 'c', 'd'] as const).map((id) => dz.nodes[id].transform.position[2])
    expect(Math.abs(zs[1] - stepY)).toBeLessThan(EPS)
    expect(Math.abs(zs[3] - 61)).toBeLessThan(EPS)
  })
})

describe('distributeNodes — gaps', () => {
  it('gives equal empty space between consecutive bboxes', () => {
    const doc = docX()
    const bboxes = bboxesX()
    const d = distributeNodes(doc, ['a', 'b', 'c', 'd'], 0, 'gaps', bboxes)
    // Span from first.min (−2) to last.max (66) is 68; minus total widths (28)
    // leaves 40 over 3 gaps → gap = 40/3.
    const gap = (66 - (-2) - (4 + 6 + 8 + 10)) / 3
    // First and last unchanged.
    expect(Math.abs(d.nodes['a'].transform.position[0] - 0)).toBeLessThan(EPS)
    expect(Math.abs(d.nodes['d'].transform.position[0] - 61)).toBeLessThan(EPS)
    // Chained centers: a at 0; b = 0 + (4+6)/2 + gap = 5 + gap; c = b +
    // (6+8)/2 + gap = b + 7 + gap; d stays at 61.
    const g = gap
    const expected = [0, 5 + g, 12 + 2 * g, 61]
    for (let i = 0; i < 4; i++) {
      expect(Math.abs(d.nodes[['a', 'b', 'c', 'd'][i]].transform.position[0] - expected[i])).toBeLessThan(EPS)
    }
  })

  it('overlapping parts are spread out with 5 mm gaps from the first one (gaps mode)', () => {
    // 3 boxes of width 10 at x = 0, 8, 16 overlap → keeping the ends would leave them overlapping,
    // so they are chained from the first: a stays at 0, b at 15, c at 30.
    const pos: Record<string, Vec3> = { a: [0, 0, 0], b: [8, 0, 0], c: [16, 0, 0] }
    const doc = docWith(
      (['a', 'b', 'c'] as const).map((id) => shape(id, 'box', [10, 10, 10], { position: pos[id] })),
      ['a', 'b', 'c'],
    )
    const bboxes: Record<string, { min: Vec3; max: Vec3 }> = {}
    for (const id of ['a', 'b', 'c']) bboxes[id] = bbOf(pos[id], [10, 10, 10])
    const d = distributeNodes(doc, ['a', 'b', 'c'], 0, 'gaps', bboxes)
    expect(Math.abs(d.nodes['a'].transform.position[0] - 0)).toBeLessThan(EPS)
    expect(Math.abs(d.nodes['b'].transform.position[0] - 15)).toBeLessThan(EPS)
    expect(Math.abs(d.nodes['c'].transform.position[0] - 30)).toBeLessThan(EPS)
  })

  it('clustered parts are spread out in centers mode too', () => {
    // all three on top of each other at x = 0 → centers mode has no span to work with
    const pos: Record<string, Vec3> = { a: [0, 0, 0], b: [0, 0, 0], c: [0, 0, 0] }
    const doc = docWith(
      (['a', 'b', 'c'] as const).map((id) => shape(id, 'box', [10, 10, 10], { position: pos[id] })),
      ['a', 'b', 'c'],
    )
    const bboxes: Record<string, { min: Vec3; max: Vec3 }> = {}
    for (const id of ['a', 'b', 'c']) bboxes[id] = bbOf(pos[id], [10, 10, 10])
    const d = distributeNodes(doc, ['a', 'b', 'c'], 0, 'centers', bboxes)
    const xs = ['a', 'b', 'c'].map((id) => d.nodes[id].transform.position[0]).sort((p, q) => p - q)
    expect(xs).toEqual([0, 15, 30])
  })
})

describe('distributeNodes — misc', () => {
  it('returns the doc unchanged for fewer than 3 nodes', () => {
    const doc = docX()
    const bboxes = bboxesX()
    const d2 = distributeNodes(doc, ['a', 'b'], 0, 'centers', bboxes)
    expect(d2).toBe(doc)
    const d1 = distributeNodes(doc, ['a'], 1, 'gaps', bboxes)
    expect(d1).toBe(doc)
  })

  it('is identity-preserving for untouched nodes', () => {
    const doc = docX()
    const bboxes = bboxesX()
    const d = distributeNodes(doc, ['a', 'b', 'c', 'd'], 0, 'centers', bboxes)
    // All four moved; add an untouched node and check its object identity is kept.
    const doc2 = docWith([...Object.values(doc.nodes), shape('e', 'box', [2, 2, 2], { position: [99, 0, 0] })], ['a', 'b', 'c', 'd', 'e'])
    const bb2 = { ...bboxes, e: bbOf([99, 0, 0], [2, 2, 2]) }
    const d2 = distributeNodes(doc2, ['a', 'b', 'c', 'd'], 0, 'centers', bb2)
    expect(d2.nodes['e']).toBe(doc2.nodes['e'])
    expect(d2.nodes['a']).not.toBe(doc2.nodes['a'])
  })
})

// ── Real world bboxes: rotated box and group ──────────────────────────────

let kernelReady = false

describe('distributeNodes — world bboxes (manifold)', () => {
  beforeAll(async () => {
    if (!kernelReady) {
      await initKernel()
      kernelReady = true
      clearEvalCache()
    }
  })

  it('a rotated box and a group participate via their world bboxes', () => {
    clearEvalCache()
    // Rotated box: 20×10×10 at (0,0,0), rotated 90° about Z → world X span [−5, 5].
    const rotated = shape('rot', 'box', [20, 10, 10], { position: [0, 0, 0], rotation: [0, 0, 90] })
    // Group with one child box 8×8×8 at (0, 0, 0) relative → world span [−4, 4] on X.
    const child = shape('ch', 'box', [8, 8, 8], { parentId: 'g', position: [0, 0, 0] })
    const group: GroupNode = {
      id: 'g',
      name: 'G',
      parentId: null,
      type: 'group',
      children: ['ch'],
      transform: { position: [20, 0, 0], rotation: [0, 0, 0] },
      color: '#888',
      hole: false,
      hidden: false,
      locked: false,
    }
    const plain = shape('pl', 'box', [10, 10, 10], { position: [60, 0, 0] })
    const doc = docWith([rotated, child, group, plain], ['rot', 'g', 'pl'])

    const bboxes: Record<string, { min: Vec3; max: Vec3 }> = {}
    for (const id of ['rot', 'g', 'pl']) {
      const bb = worldBBox(doc, id)
      bboxes[id] = { min: [bb.min[0], bb.min[1], bb.min[2]], max: [bb.max[0], bb.max[1], bb.max[2]] }
    }

    // Sanity: world bboxes are what we expect.
    expect(Math.abs(bboxes.rot.min[0] - -5)).toBeLessThan(1e-3)
    expect(Math.abs(bboxes.rot.max[0] - 5)).toBeLessThan(1e-3)
    expect(Math.abs(bboxes.g.min[0] - 16)).toBeLessThan(1e-3)
    expect(Math.abs(bboxes.g.max[0] - 24)).toBeLessThan(1e-3)

    const d = distributeNodes(doc, ['rot', 'g', 'pl'], 0, 'centers', bboxes)
    // Centers: 0, 20, 60 → step 30 → targets 0, 30, 60.
    expect(Math.abs(d.nodes['rot'].transform.position[0] - 0)).toBeLessThan(EPS)
    expect(Math.abs(d.nodes['g'].transform.position[0] - 30)).toBeLessThan(EPS)
    expect(Math.abs(d.nodes['pl'].transform.position[0] - 60)).toBeLessThan(EPS)
  })
})

// ── Store: one undo step ───────────────────────────────────────────────────

function freshStore() {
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
    lastDuplicate: null,
  })
}

describe('store.distribute', () => {
  it('moves selected nodes and pushes exactly one undo step', () => {
    freshStore()
    const s = useStore.getState()
    const labels = ['a', 'b', 'c', 'd'] as const
    const ids = labels.map((id) => s.addShape({ kind: 'box', size: SIZE_X[id] }))
    // Move them to irregular x positions.
    ids.forEach((id, i) => {
      s.updateNode(id, { transform: { position: [...POS_X[labels[i]]] as Vec3, rotation: [0, 0, 0] } })
    })
    s.select(ids)

    const bboxes: Record<string, { min: Vec3; max: Vec3 }> = {}
    ids.forEach((id, i) => { bboxes[id] = bbOf(POS_X[labels[i]], SIZE_X[labels[i]]) })

    const pastLen = useStore.getState().past.length
    s.distribute(0, 'centers', bboxes)
    const s2 = useStore.getState()
    expect(s2.past.length).toBe(pastLen + 1)
    expect(s2.future.length).toBe(0)

    // Even spacing applied: positions should be 0, 61/3, 122/3, 61.
    const centers = ids.map((id) => s2.doc.nodes[id].transform.position[0])
    const step = 61 / 3
    expect(Math.abs(centers[0] - 0)).toBeLessThan(EPS)
    expect(Math.abs(centers[1] - step)).toBeLessThan(EPS)
    expect(Math.abs(centers[2] - step * 2)).toBeLessThan(EPS)
    expect(Math.abs(centers[3] - 61)).toBeLessThan(EPS)

    // Undo restores the original positions.
    s2.undo()
    const s3 = useStore.getState()
    const restored = ids.map((id) => s3.doc.nodes[id].transform.position[0])
    expect(restored).toEqual([0, 13, 50, 61])
  })

  it('is a no-op (no undo step) when fewer than 3 are selected', () => {
    freshStore()
    const s = useStore.getState()
    const a = s.addShape({ kind: 'box' })
    const b = s.addShape({ kind: 'box' })
    s.select([a, b])
    const pastLen = useStore.getState().past.length
    s.distribute(0, 'centers', { [a]: bbOf([0, 0, 0], [10, 10, 10]), [b]: bbOf([20, 0, 0], [10, 10, 10]) })
    expect(useStore.getState().past.length).toBe(pastLen)
  })
})
