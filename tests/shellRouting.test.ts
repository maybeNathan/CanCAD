import { describe, it, expect, beforeAll, afterEach } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import { evaluateLocal, clearEvalCache } from '../src/geometry/evaluate'
import { setShellRunner, clearShellCache, flushShells, type ShellRunner } from '../src/geometry/shellRouting'
import { shellManifold } from '../src/geometry/shell'
import { useShellStore } from '../src/geometry/shellStore'
import { exportDoc } from '../src/io/exportDoc'
import { emptyDoc } from '../src/model/types'
import { addShape, updateNode } from '../src/model/ops'

let wasm: any
beforeAll(async () => { wasm = await initKernel() })
afterEach(() => { setShellRunner(null); clearShellCache(); clearEvalCache() })

// Fake worker: same computation, but asynchronous (like the real worker), counting jobs.
let jobs = 0
const fakeRunner: ShellRunner = async (job) => {
  jobs++
  await new Promise((r) => setTimeout(r, 5))
  const base = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: job.positions, triVerts: job.tris }))
  const out = shellManifold(wasm, base, job.spec).getMesh()
  return { positions: Float32Array.from(out.vertProperties), indices: Uint32Array.from(out.triVerts) }
}

function cupDoc() {
  let doc = emptyDoc()
  const a = addShape(doc, { kind: 'box', size: [40, 40, 30], params: {}, color: '#f00' }); doc = a.doc
  doc = updateNode(doc, a.id, { shell: { thickness: 2, open: 'top' } } as any)
  return { doc, id: a.id }
}

describe('async shell routing', () => {
  it('shows the solid placeholder, then the shell after the worker lands (one job, deduped)', async () => {
    jobs = 0
    setShellRunner(fakeRunner)
    const { doc, id } = cupDoc()
    const v0 = useShellStore.getState().version
    expect(evaluateLocal(doc, id).volume()).toBeCloseTo(40 * 40 * 30, 3) // placeholder = solid
    expect(useShellStore.getState().pending).toBe(1)
    evaluateLocal(doc, id) // same hash → cached placeholder, no second job
    await flushShells()
    expect(jobs).toBe(1)
    expect(useShellStore.getState().pending).toBe(0)
    expect(useShellStore.getState().version).toBeGreaterThan(v0)
    expect(evaluateLocal(doc, id).volume()).toBeLessThan(40 * 40 * 30 * 0.35) // hollow now
  })

  it('moving the part reuses the result (no new job)', async () => {
    jobs = 0
    setShellRunner(fakeRunner)
    const { doc, id } = cupDoc()
    evaluateLocal(doc, id)
    await flushShells()
    const moved = updateNode(doc, id, { transform: { position: [50, 0, 0], rotation: [0, 0, 30] } } as any)
    expect(evaluateLocal(moved, id).volume()).toBeLessThan(40 * 40 * 30 * 0.35)
    expect(jobs).toBe(1)
  })

  it('export waits for the shell (never exports the solid placeholder)', async () => {
    setShellRunner(fakeRunner)
    const { doc } = cupDoc()
    const solid = await (async () => { setShellRunner(null); clearEvalCache(); const d = { ...doc, nodes: { ...doc.nodes } }
      const n: any = Object.values(d.nodes)[0]; d.nodes[n.id] = { ...n, shell: undefined }
      const r = await exportDoc(d, 'stl'); return new DataView(r.data as ArrayBuffer).getUint32(80, true) })()
    setShellRunner(fakeRunner); clearEvalCache()
    const r = await exportDoc(doc, 'stl')
    const tris = new DataView(r.data as ArrayBuffer).getUint32(80, true)
    expect(tris).toBeGreaterThan(solid * 4) // hollow cup has far more triangles than a 12-tri box
  })

  it('worker failure → error in shellStore, part stays solid', async () => {
    setShellRunner(async () => { throw new Error('boom') })
    const { doc, id } = cupDoc()
    evaluateLocal(doc, id)
    await flushShells()
    expect(useShellStore.getState().errors[id]).toMatch(/boom/)
    expect(evaluateLocal(doc, id).volume()).toBeCloseTo(40 * 40 * 30, 3)
    // re-evaluating after the failure must not start another job
    expect(useShellStore.getState().pending).toBe(0)
  })
})
