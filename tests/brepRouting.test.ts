// BoolForge — async B-rep routing tests (fake BrepApi, no worker).
//
// Covers: cache null→mesh, version bumps, in-flight dedupe, evaluate.ts using
// the fake mesh for a filleted node (and falling back before resolve), nodes
// without fillets being unaffected, per-node error recording, and flushBrep.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import { evaluateLocal, clearEvalCache } from '../src/geometry/evaluate'
import {
  setBrepApi,
  getBrepApi,
  requestBrepMesh,
  flushBrep,
  clearBrepCache,
  subtreeHash,
} from '../src/geometry/brepRouting'
import { useBrepStore } from '../src/geometry/brepStore'
import type { BrepApi } from '../src/brep/api'
import type { Doc, ShapeNode, MeshAsset } from '../src/model/types'

let wasm: any

// A known cube mesh (unit cube, 8 verts, 12 tris) — the fake worker returns
// this after a short delay so we can observe the null → mesh transition.
const FAKE_CUBE: MeshAsset = {
  name: 'fake-cube',
  positions: [
    0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0,
    0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1,
  ],
  indices: [
    0, 1, 2, 0, 2, 3, // bottom
    4, 6, 5, 4, 7, 6, // top
    0, 4, 5, 0, 5, 1, // front
    1, 5, 6, 1, 6, 2, // right
    2, 6, 7, 2, 7, 3, // back
    3, 7, 4, 3, 4, 0, // left
  ],
}

// Build a minimal doc with one filleted box (and optionally an unfilleted box).
function makeDoc(filleted: boolean): Doc {
  const boxId = 'box_f'
  const nodes: Record<string, any> = {
    [boxId]: {
      id: boxId,
      name: 'FilletBox',
      parentId: null,
      type: 'shape',
      kind: 'box',
      size: [10, 10, 10],
      params: {},
      color: '#e8562a',
      hole: false,
      hidden: false,
      locked: false,
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
      fillets: filleted
        ? [{ id: 'f1', edges: { kind: 'all' }, radius: 2, style: 'round' }]
        : undefined,
    },
  }
  const rootOrder = [boxId]
  if (!filleted) {
    // Add a plain unfilleted box to prove it is never routed to B-rep.
    nodes['box_plain'] = {
      id: 'box_plain',
      name: 'Plain',
      parentId: null,
      type: 'shape',
      kind: 'box',
      size: [10, 10, 10],
      params: {},
      color: '#e8562a',
      hole: false,
      hidden: false,
      locked: false,
      transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
    }
    rootOrder.push('box_plain')
  }
  return {
    version: 2,
    name: 'brep-test',
    nodes,
    rootOrder,
    assets: {},
    settings: { gridStep: 1, rotateStep: 15, snapEnabled: true, workplaneSize: [200, 200] },
  }
}

// Fake BrepApi: `mesh` resolves with FAKE_CUBE after `delay` ms; records calls.
function makeFakeApi(opts: { delay?: number; failMessage?: string } = {}): BrepApi & { meshCalls(): number } {
  const delay = opts.delay ?? 30
  let calls = 0
  const impl: BrepApi = {
    supported: () => ({ ok: true }),
    edges: async () => [],
    mesh: async (): Promise<MeshAsset> => {
      calls++
      return new Promise((resolve, reject) => {
        setTimeout(() => {
          if (opts.failMessage) reject(new Error(opts.failMessage))
          else resolve(FAKE_CUBE)
        }, delay)
      })
    },
    step: async () => new Uint8Array([0x53, 0x54, 0x45, 0x50]),
  }
  return Object.assign(impl, { meshCalls: () => calls })
}

beforeAll(async () => {
  wasm = await initKernel()
})

beforeEach(() => {
  clearEvalCache()
  clearBrepCache()
  setBrepApi(null)
  // Reset the store counters for a clean slate.
  useBrepStore.setState({ version: 0, pending: 0, errors: {} })
})

function tick(ms = 80): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

describe('brepRouting: requestBrepMesh caching', () => {
  it('returns null then the mesh after resolve, and bumps version', async () => {
    const api = makeFakeApi({ delay: 20 })
    setBrepApi(api)
    const doc = makeDoc(true)
    const boxId = 'box_f'

    // Before resolve: null (placeholder fallback).
    expect(requestBrepMesh(doc, boxId)).toBeNull()
    expect(useBrepStore.getState().pending).toBe(1)
    const v0 = useBrepStore.getState().version

    // Second call while in flight is also null (dedupe), still one pending.
    expect(requestBrepMesh(doc, boxId)).toBeNull()
    expect(useBrepStore.getState().pending).toBe(1)
    // The worker call is kicked off in a microtask; yield once so it registers.
    await tick(1)
    expect(api.meshCalls()).toBe(1)

    await tick(60)
    expect(useBrepStore.getState().pending).toBe(0)
    expect(useBrepStore.getState().version).toBeGreaterThan(v0)

    // Now cached: returns the mesh, no new worker call.
    const mesh = requestBrepMesh(doc, boxId)
    expect(mesh).not.toBeNull()
    expect(mesh!.name).toBe('fake-cube')
    expect(mesh!.positions).toEqual(FAKE_CUBE.positions)
    expect(api.meshCalls()).toBe(1)
  })

  it('dedupes concurrent in-flight requests per hash', async () => {
    const api = makeFakeApi({ delay: 40 })
    setBrepApi(api)
    const doc = makeDoc(true)
    const boxId = 'box_f'

    const r1 = requestBrepMesh(doc, boxId)
    const r2 = requestBrepMesh(doc, boxId)
    expect(r1).toBeNull()
    expect(r2).toBeNull()
    await tick(1) // let the microtask kick off the (single) worker call
    expect(api.meshCalls()).toBe(1) // only one worker call (deduped)

    await tick(80)
    expect(requestBrepMesh(doc, boxId)).not.toBeNull()
    expect(api.meshCalls()).toBe(1)
  })
})

describe('brepRouting: evaluate.ts integration', () => {
  it('uses normal geometry before resolve, then the B-rep mesh', async () => {
    const api = makeFakeApi({ delay: 30 })
    setBrepApi(api)
    const doc = makeDoc(true)
    const boxId = 'box_f'

    // Before resolve: filleted node falls back to the plain 10×10×10 box
    // (centered at origin, so max = 5). The mesh request is kicked off inside
    // buildLocal via a microtask.
    const before = evaluateLocal(doc, boxId)
    expect(before.boundingBox().max[0]).toBeCloseTo(5, 4)
    expect(before.boundingBox().max[1]).toBeCloseTo(5, 4)
    expect(before.boundingBox().max[2]).toBeCloseTo(10, 4)
    before.delete()

    await tick(80) // let the fake mesh resolve + version bump
    clearEvalCache() // force rebuild with the new version hash

    const after = evaluateLocal(doc, boxId)
    const bb = after.boundingBox()
    // The fake cube mesh is a unit cube [0,1]^3 — clearly not the centered box.
    expect(bb.max[0]).toBeCloseTo(1, 4)
    expect(bb.max[1]).toBeCloseTo(1, 4)
    expect(bb.max[2]).toBeCloseTo(1, 4)
    after.delete()
  })

  it('does not affect nodes without fillets (no B-rep call)', async () => {
    const api = makeFakeApi({ delay: 30 })
    setBrepApi(api)
    const doc = makeDoc(false) // plain box only

    const m = evaluateLocal(doc, 'box_plain')
    expect(m.boundingBox().max[0]).toBeCloseTo(5, 4)
    expect(m.boundingBox().max[2]).toBeCloseTo(10, 4)
    m.delete()

    // Even after waiting, no mesh request was ever made for the plain node.
    await tick(80)
    expect(api.meshCalls()).toBe(0)
  })
})

describe('brepRouting: errors', () => {
  it('records the error per node and bumps version', async () => {
    const api = makeFakeApi({ delay: 20, failMessage: 'fillet failed' })
    setBrepApi(api)
    const doc = makeDoc(true)
    const boxId = 'box_f'

    expect(requestBrepMesh(doc, boxId)).toBeNull()
    await tick(60)

    expect(useBrepStore.getState().errors[boxId]).toBe('fillet failed')
    expect(useBrepStore.getState().pending).toBe(0)
    expect(useBrepStore.getState().version).toBeGreaterThan(0)
    // The failure is not cached, so a fresh request would retry the worker —
    // but we only verify the error was recorded once.
    expect(api.meshCalls()).toBe(1)
  })
})

describe('brepRouting: flushBrep', () => {
  it('resolves once filleted nodes have meshes', async () => {
    const api = makeFakeApi({ delay: 30 })
    setBrepApi(api)
    const doc = makeDoc(true)
    const boxId = 'box_f'

    // Kick off, then flush should wait for it.
    requestBrepMesh(doc, boxId)
    let resolved = false
    await Promise.race([
      flushBrep(doc).then(() => { resolved = true }),
      tick(200),
    ])
    expect(resolved).toBe(true)
    expect(requestBrepMesh(doc, boxId)).not.toBeNull()
    expect(api.meshCalls()).toBe(1)
  })

  it('resolves immediately when nothing is filleted', async () => {
    const api = makeFakeApi({ delay: 100 })
    setBrepApi(api)
    const doc = makeDoc(false)
    let resolved = false
    await Promise.race([
      flushBrep(doc).then(() => { resolved = true }),
      tick(200),
    ])
    expect(resolved).toBe(true)
    expect(api.meshCalls()).toBe(0)
  })

  it('rejects when the in-flight fillet fails (error is recorded in store)', async () => {
    const api = makeFakeApi({ delay: 20, failMessage: 'boom' })
    setBrepApi(api)
    const doc = makeDoc(true)
    const boxId = 'box_f'

    requestBrepMesh(doc, boxId)
    // The in-flight promise rejects; flushBrep awaits it, so the rejection
    // propagates to the caller (export catches it). The error is also recorded
    // per-node in brepStore for the Inspector to display.
    await expect(flushBrep(doc)).rejects.toThrow('boom')
    expect(useBrepStore.getState().errors[boxId]).toBe('boom')
  })
})

describe('brepRouting: subtreeHash', () => {
  it('changes when fillets change and includes asset refs', () => {
    const doc1 = makeDoc(false) // no fillets
    const doc2 = makeDoc(true) // with fillets
    const h1 = subtreeHash(doc1, 'box_f')
    const h2 = subtreeHash(doc2, 'box_f')
    expect(h1).not.toBe(h2)
  })
})

import { subtreeHash } from '../src/geometry/brepRouting'
import { emptyDoc as _emptyDoc } from '../src/model/types'
import { addShape as _addShape, groupNodes as _groupNodes, updateNode as _updateNode } from '../src/model/ops'

describe('subtreeHash (B-rep cache key)', () => {
  const mk = () => {
    let doc = _emptyDoc()
    const a = _addShape(doc, { kind: 'box', size: [20, 20, 20], params: {}, color: '#f00' }); doc = a.doc
    doc = _updateNode(doc, a.id, { fillets: [{ id: 'f', edges: { kind: 'top' }, radius: 2, style: 'round' }] } as any)
    return { doc, id: a.id }
  }
  it("moving / renaming / recolouring a filleted part does not change its key (no OpenCascade rebuild while dragging)", () => {
    const { doc, id } = mk()
    const h0 = subtreeHash(doc, id)
    const moved = _updateNode(doc, id, { transform: { position: [30, 5, 0], rotation: [0, 0, 45] }, name: 'x', color: '#00f' } as any)
    expect(subtreeHash(moved, id)).toBe(h0)
    expect(subtreeHash(_updateNode(doc, id, { size: [30, 20, 20] } as any), id)).not.toBe(h0)
  })
  it('group-level fillet edits change the group key; child placement does too', () => {
    let doc = _emptyDoc()
    const a = _addShape(doc, { kind: 'box', size: [20, 20, 20], params: {}, color: '#f00' }); doc = a.doc
    const b = _addShape(doc, { kind: 'cylinder', size: [5, 5, 30], params: {}, color: '#0f0', hole: true }); doc = b.doc
    const g = _groupNodes(doc, [a.id, b.id]); doc = g.doc
    doc = _updateNode(doc, g.id, { fillets: [{ id: 'f', edges: { kind: 'top' }, radius: 1, style: 'chamfer' }] } as any)
    const h0 = subtreeHash(doc, g.id)
    expect(subtreeHash(_updateNode(doc, g.id, { fillets: [{ id: 'f', edges: { kind: 'top' }, radius: 2, style: 'chamfer' }] } as any), g.id)).not.toBe(h0)
    expect(subtreeHash(_updateNode(doc, b.id, { transform: { position: [5, 0, 0], rotation: [0, 0, 0] } } as any), g.id)).not.toBe(h0)
    expect(subtreeHash(_updateNode(doc, g.id, { transform: { position: [50, 0, 0], rotation: [0, 0, 0] } } as any), g.id)).toBe(h0)
  })
})
