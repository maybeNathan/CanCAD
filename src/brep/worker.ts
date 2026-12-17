// CanCAD B-rep spike worker — thin message adapter over core.ts.
// Loads OpenCascade wasm, initializes core, then answers 'build', 'edges',
// and 'step' requests from the client.

/// <reference lib="webworker" />

// The package exports a default `init()` (see replicad_single.d.ts).
import initOC from 'replicad-opencascadejs'
import wasmUrl from 'replicad-opencascadejs/wasm?url'
import * as R from 'replicad'
import manifoldModule from 'manifold-3d'

import {
  initCore,
  buildShape,
  buildMesh,
  listEdges,
  exportStep,
  importStep,
} from './core'

import type {
  Recipe,
  WorkerRequest,
  WorkerReply,
  OkReply,
  ErrorReply,
  InitReply,
} from './protocol'

const self = globalThis as unknown as DedicatedWorkerGlobalScope

// ---------- Helpers ----------

function replyBuild(id: string, recipe: Recipe): WorkerReply {
  const t0 = performance.now()
  try {
    const mesh = buildMesh(recipe)
    return {
      id,
      ok: true,
      mesh,
      ms: performance.now() - t0,
    }
  } catch (err: any) {
    return { id, ok: false, error: String(err?.message ?? err), ms: 0 }
  }
}

function replyEdges(id: string, recipe: Recipe): WorkerReply {
  const t0 = performance.now()
  try {
    const edges = listEdges(recipe)
    return { id, ok: true, edges, ms: performance.now() - t0 }
  } catch (err: any) {
    return { id, ok: false, error: String(err?.message ?? err), ms: 0 }
  }
}

async function replyStep(id: string, recipes: Recipe[]): Promise<WorkerReply> {
  const t0 = performance.now()
  try {
    const stepData = await exportStep(recipes)
    return { id, ok: true, step: stepData, ms: performance.now() - t0 }
  } catch (err: any) {
    return { id, ok: false, error: String(err?.message ?? err), ms: 0 }
  }
}

async function replyStepImport(id: string, data: Uint8Array): Promise<WorkerReply> {
  const t0 = performance.now()
  try {
    const mesh = await importStep(data)
    return { id, ok: true, mesh, ms: performance.now() - t0 }
  } catch (err: any) {
    return { id, ok: false, error: String(err?.message ?? err), ms: 0 }
  }
}

// ---------- Message handling ----------

self.onmessage = (ev: MessageEvent) => {
  const msg = ev.data as WorkerRequest
  if (msg.op === 'build') {
    const reply = replyBuild(msg.id, msg.recipe)
    const transfers: ArrayBuffer[] = []
    if (reply.ok && (reply as any).mesh) {
      transfers.push((reply as any).mesh.positions.buffer, (reply as any).mesh.indices.buffer)
    }
    self.postMessage(reply, transfers)
    return
  }
  if (msg.op === 'edges') {
    const reply = replyEdges(msg.id, msg.recipe)
    self.postMessage(reply)
    return
  }
  if (msg.op === 'step') {
    replyStep(msg.id, msg.recipes).then(reply => {
      self.postMessage(reply)
    })
    return
  }
  if (msg.op === 'step-import') {
    replyStepImport(msg.id, msg.data).then(reply => {
      const transfers: ArrayBuffer[] = []
      if (reply.ok && (reply as any).mesh) {
        transfers.push((reply as any).mesh.positions.buffer, (reply as any).mesh.indices.buffer)
      }
      self.postMessage(reply, transfers)
    })
    return
  }
  self.postMessage({ id: '?', ok: false, error: `Unknown op` } as WorkerReply)
}

// ---------- Init ----------

async function initialize() {
  const t0 = performance.now()
  try {
    const oc: any = await initOC({ locateFile: () => wasmUrl })
    initCore(oc)
    const manifoldWasm: any = await manifoldModule()
    manifoldWasm.setup()
    R.setManifold(manifoldWasm)
    self.postMessage({ id: 'init', ok: true, ms: performance.now() - t0 } as InitReply)
  } catch (err: any) {
    self.postMessage({
      id: 'init',
      ok: false,
      error: String(err?.message ?? err),
      ms: performance.now() - t0,
    } as InitReply)
  }
}

initialize()
