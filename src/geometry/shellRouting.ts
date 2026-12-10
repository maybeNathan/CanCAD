// Async shell routing (placeholder-then-swap, same idea as brepRouting.ts).
//
// evaluate.ts calls `shellLocal(wasm, key, nodeId, base, spec)` for a node with `shell`:
//   - no runner installed (node / unit tests) → synchronous shellManifold, as before
//   - cached result for `key` → that mesh as a Manifold
//   - otherwise → start a worker job (deduped by key), bump useShellStore.pending, and return a COPY
//     of the unshelled base as a placeholder. When the job lands, `version` bumps and evaluate/sync
//     (which fold the version into their cache hash for shelled subtrees) rebuild with the result.
// `key` must identify the base geometry + spec (evaluate passes the node's local content hash).
// The same worker + cache also runs organic joins (blend.ts): `blendLocal` returns the fillet to
// union onto a group's plain union (placeholder: no fillet, i.e. the hard seam).
import type { ShellSpec, BlendSpec } from '../model/types'
import { shellManifold } from './shell'
import { blendFillet, toPartMesh, type PartMesh } from './blend'
import { useShellStore } from './shellStore'

export interface ShellJob {
  op?: 'shell'
  positions: Float32Array
  tris: Uint32Array
  spec: ShellSpec
}
export interface BlendJob {
  op: 'blend'
  parts: PartMesh[]
  radius: number
}
export interface ShellResult {
  positions: Float32Array
  indices: Uint32Array
}
export type ShellRunner = (job: ShellJob | BlendJob) => Promise<ShellResult>

let runner: ShellRunner | null = null
/** Install the worker runner (App.tsx); null = synchronous (tests / node). */
export function setShellRunner(r: ShellRunner | null): void {
  runner = r
}

const MAX_CACHE = 24
const results = new Map<string, ShellResult>() // insertion order = LRU order
const inFlight = new Map<string, Promise<void>>()
// Keys whose job failed: don't restart them on every re-evaluation (the version bump after a failure
// re-runs evaluate, which would otherwise loop). Editing the part changes the key → fresh attempt.
const failed = new Set<string>()

export function clearShellCache(): void {
  results.clear()
  inFlight.clear()
  failed.clear()
}

export function shellLocal(wasm: any, key: string, nodeId: string, base: any, spec: ShellSpec): any {
  if (!runner) return shellManifold(wasm, base, spec)

  const hit = results.get(key)
  if (hit) {
    results.delete(key) // refresh LRU position
    results.set(key, hit)
    return resultToManifold(wasm, hit, base)
  }
  if (!inFlight.has(key) && !failed.has(key)) start(key, nodeId, base, spec)
  return base.translate([0, 0, 0]) // placeholder: the solid part until the shell lands
}

/** Organic join fillet for a group's solid children (already in the group's frame), or null.
 *  Async like shellLocal: until the worker answers, returns null (= plain union, hard seam). */
export function blendLocal(wasm: any, key: string, nodeId: string, parts: any[], spec: BlendSpec): any | null {
  if (parts.length < 2 || !(spec.radius > 0)) return null
  if (!runner) return blendFillet(wasm, parts.map(toPartMesh), spec.radius)
  const hit = results.get(key)
  if (hit) {
    results.delete(key)
    results.set(key, hit)
    if (hit.indices.length === 0) return null
    try {
      const mesh = new wasm.Mesh({ numProp: 3, vertProperties: hit.positions, triVerts: hit.indices })
      mesh.merge()
      return new wasm.Manifold(mesh)
    } catch {
      return null
    }
  }
  if (!inFlight.has(key) && !failed.has(key)) {
    const job: BlendJob = { op: 'blend', parts: parts.map(toPartMesh), radius: spec.radius }
    run(key, nodeId, job, 'Organic join')
  }
  return null
}

function start(key: string, nodeId: string, base: any, spec: ShellSpec) {
  const mesh = base.getMesh()
  const n = mesh.numProp
  const positions = new Float32Array((mesh.vertProperties.length / n) * 3)
  for (let v = 0; v < positions.length / 3; v++) for (let a = 0; a < 3; a++) positions[3 * v + a] = mesh.vertProperties[n * v + a]
  const tris = Uint32Array.from(mesh.triVerts)
  run(key, nodeId, { positions, tris, spec }, 'Shell')
}

function run(key: string, nodeId: string, job: ShellJob | BlendJob, what: string) {
  const r = runner!
  const st = useShellStore.getState()
  st.setPending(st.pending + 1)
  const p = r(job)
    .then((res) => {
      results.set(key, res)
      while (results.size > MAX_CACHE) results.delete(results.keys().next().value as string)
      useShellStore.getState().setError(nodeId, null)
    })
    .catch((err) => {
      failed.add(key)
      useShellStore.getState().setError(nodeId, `${what} failed: ${err instanceof Error ? err.message : String(err)}`)
    })
    .finally(() => {
      inFlight.delete(key)
      const s = useShellStore.getState()
      s.setPending(s.pending - 1)
      s.bumpVersion()
    })
  inFlight.set(key, p)
}

function resultToManifold(wasm: any, res: ShellResult, base: any): any {
  if (res.indices.length === 0) return base.translate([0, 0, 0])
  try {
    const mesh = new wasm.Mesh({ numProp: 3, vertProperties: res.positions, triVerts: res.indices })
    mesh.merge()
    return new wasm.Manifold(mesh)
  } catch {
    return base.translate([0, 0, 0])
  }
}

/** Resolve once no shell job is in flight (export calls this after priming evaluation). */
export async function flushShells(): Promise<void> {
  while (inFlight.size > 0) await Promise.all([...inFlight.values()])
}

export function shellsPending(): boolean {
  return inFlight.size > 0
}

/** Browser runner backed by a module worker (one worker, jobs serialized by id). */
export function createWorkerShellRunner(): ShellRunner {
  let worker: Worker | null = null
  let seq = 0
  const waiting = new Map<number, { resolve: (r: ShellResult) => void; reject: (e: Error) => void }>()
  const ensure = () => {
    if (worker) return worker
    worker = new Worker(new URL('./shellWorker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (ev) => {
      const { id, error, positions, indices } = ev.data
      const w = waiting.get(id)
      if (!w) return
      waiting.delete(id)
      if (error) w.reject(new Error(error))
      else w.resolve({ positions, indices })
    }
    worker.onerror = (ev) => {
      for (const w of waiting.values()) w.reject(new Error(ev.message || 'shell worker crashed'))
      waiting.clear()
      worker?.terminate()
      worker = null
    }
    return worker
  }
  return (job) =>
    new Promise<ShellResult>((resolve, reject) => {
      const id = ++seq
      waiting.set(id, { resolve, reject })
      const transfer = job.op === 'blend' ? job.parts.flatMap((q) => [q.positions.buffer, q.tris.buffer]) : [job.positions.buffer, job.tris.buffer]
      ensure().postMessage({ id, ...job }, transfer)
    })
}
