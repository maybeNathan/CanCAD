// CanCAD B-rep spike client — lazily spawns src/brep/worker.ts and exposes
// promise-based build/edges calls. The worker (and the OpenCascade wasm it
// loads) is only touched on first use, so the main bundle stays untouched.

import type { BrepMesh, EdgeInfo, ErrorReply, InitReply, OkReply, Recipe, WorkerReply } from './protocol'

export type BrepStatus = 'idle' | 'loading' | 'ready'

export interface BrepMeshAsset {
  positions: Float32Array
  indices: Uint32Array
}

export interface EdgesResult {
  edges: EdgeInfo[]
  ms: number
}

let worker: Worker | null = null
let status: BrepStatus = 'idle'
let initMs = 0
const pendingMap = new Map<string, { resolve: (r: OkReply) => void; reject: (e: Error) => void }>()
let nextId = 1

export function brepStatus(): BrepStatus {
  return status
}

function onMessage(ev: MessageEvent): void {
  const reply = ev.data as WorkerReply
  // Type guards for the union (id === 'init' alone doesn't narrow).
  const isInit = (r: WorkerReply): r is InitReply => r.id === 'init'
  const isErr = (r: WorkerReply): r is ErrorReply => r.ok === false
  if (isInit(reply)) {
    if (reply.ok) {
      status = 'ready'
      settleInit(true)
    } else {
      status = 'idle'
      const err = new Error(reply.error ?? 'worker init failed')
      settleInit(false, err)
      rejectAll(err)
    }
    return
  }
  if (isErr(reply)) {
    const pending = pendingMap.get(reply.id)
    if (pending) {
      pendingMap.delete(reply.id)
      pending.reject(new Error(reply.error))
    }
    return
  }
  const pending = pendingMap.get(reply.id)
  if (!pending) return
  pendingMap.delete(reply.id)
  pending.resolve(reply)
}

function rejectAll(err: Error): void {
  for (const p of pendingMap.values()) p.reject(err)
  pendingMap.clear()
}

let initResolve: ((ok: boolean) => void) | null = null

function settleInit(ok: boolean, err?: Error): void {
  const r = initResolve
  initResolve = null
  if (!r) return
  if (ok) r(true)
  else r(false) // rejection is handled by the promise wrapper below
}

function ensureWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = onMessage
  worker.onerror = (ev) => {
    status = 'idle'
    settleInit(false, new Error(ev.message || 'worker crashed'))
    rejectAll(new Error(ev.message || 'worker crashed'))
  }
  const t0 = performance.now()
  workerReady = new Promise<void>((resolve, reject) => {
    initResolve = (ok: boolean) => {
      if (ok) {
        initMs = performance.now() - t0
        resolve()
      } else {
        reject(new Error('brep worker init failed'))
      }
    }
  })
  status = 'loading'
  return worker
}

let workerReady: Promise<void> | null = null
const REQUEST_TIMEOUT_MS = 20_000

function request(recipe: Recipe | Recipe[], op: 'build' | 'edges' | 'step'): Promise<OkReply> {
  if (!workerReady) ensureWorker()
  return workerReady!.then(() => {
    const id = `req-${nextId++}`
    return new Promise<OkReply>((resolve, reject) => {
      // OpenCascade can hang on degenerate fillets: kill & recycle the worker after a timeout.
      const timer = setTimeout(() => {
        if (!pendingMap.has(id)) return
        worker?.terminate()
        worker = null
        workerReady = null
        status = 'idle'
        rejectAll(new Error('Fillet computation timed out — try a smaller radius or fewer edges'))
      }, REQUEST_TIMEOUT_MS)
      pendingMap.set(id, {
        resolve: (v: OkReply) => { clearTimeout(timer); resolve(v) },
        reject: (e: Error) => { clearTimeout(timer); reject(e) },
      })
      worker!.postMessage(op === 'step' ? { op, id, recipes: recipe } : { op, id, recipe })
    })
  })
}

export async function brepBuild(recipe: Recipe): Promise<{ mesh: BrepMeshAsset; ms: number }> {
  const reply = await request(recipe, 'build')
  if (!reply.mesh) throw new Error('build reply missing mesh')
  return { mesh: reply.mesh, ms: reply.ms }
}

export async function brepEdges(recipe: Recipe): Promise<EdgesResult> {
  const reply = await request(recipe, 'edges')
  if (!reply.edges) throw new Error('edges reply missing edges')
  return { edges: reply.edges, ms: reply.ms }
}

/** STEP export of several recipes through the shared worker (waits for OpenCascade init). */
export async function brepStep(recipes: Recipe[]): Promise<Uint8Array> {
  const reply: any = await request(recipes, 'step')
  if (!reply.step) throw new Error('STEP reply missing data')
  return reply.step as Uint8Array
}

/** STEP import through the shared worker: file bytes -> tessellated mesh. */
export async function brepStepImport(data: Uint8Array): Promise<{ mesh: BrepMeshAsset; ms: number }> {
  if (!workerReady) ensureWorker()
  return workerReady!.then(() => {
    const id = `req-${nextId++}`
    return new Promise<OkReply>((resolve, reject) => {
      // Same hang-protection as request(): recycle the worker if OCCT never answers.
      const timer = setTimeout(() => {
        if (!pendingMap.has(id)) return
        worker?.terminate()
        worker = null
        workerReady = null
        status = 'idle'
        rejectAll(new Error('STEP import timed out — is the file valid?'))
      }, REQUEST_TIMEOUT_MS)
      pendingMap.set(id, {
        resolve: (v: OkReply) => { clearTimeout(timer); resolve(v) },
        reject: (e: Error) => { clearTimeout(timer); reject(e) },
      })
      worker!.postMessage({ op: 'step-import', id, data })
    })
  }).then((reply) => {
    if (!reply.mesh) throw new Error('STEP import reply missing mesh')
    return { mesh: reply.mesh as unknown as BrepMeshAsset, ms: reply.ms }
  })
}
