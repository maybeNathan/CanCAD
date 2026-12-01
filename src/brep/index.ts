// BoolForge B-rep API — implements the BrepApi contract from api.ts.
// Provides both browser (worker-based) and node (direct) implementations.

import type { Doc, EdgeRef, MeshAsset, Vec3 } from '../model/types'
import type { BrepApi, BrepSupport, PickEdge } from './api'
import type { Recipe, EdgeInfo } from './protocol'
import { brepSupport as _brepSupport, buildRecipe } from './recipe'
import {
  initCore,
  buildMesh as _buildMesh,
  listEdges as _listEdges,
  exportStep as _exportStep,
  isReady,
} from './core'

import { brepStatus, brepBuild, brepEdges } from './client'

// ---------- Browser implementation (worker-based) ----------

export function createBrepApi(): BrepApi {
  return {
    supported(doc, id) {
      return _brepSupport(doc, id)
    },

    async mesh(doc, id) {
      const recipe = buildRecipe(doc, id, { includeOwnFillets: true, frame: 'local' })
      const result = await brepBuild(recipe)
      return {
        name: '',
        positions: Array.from(result.mesh.positions),
        indices: Array.from(result.mesh.indices),
      }
    },

    async edges(doc, id) {
      const recipe = buildRecipe(doc, id, { includeOwnFillets: false, frame: 'local' })
      const result = await brepEdges(recipe)
      // Map EdgeInfo → PickEdge with EdgeRef
      return result.edges.map((e: EdgeInfo) => {
        const mid: Vec3 = [e.mid[0], e.mid[1], e.mid[2]]
        const dir: Vec3 = [e.b[0] - e.a[0], e.b[1] - e.a[1], e.b[2] - e.a[2]]
        const len = Math.sqrt(dir[0] ** 2 + dir[1] ** 2 + dir[2] ** 2)
        const unitDir: Vec3 = len > 1e-12
          ? [dir[0] / len, dir[1] / len, dir[2] / len]
          : [0, 0, 1]
        return {
          index: e.index,
          a: e.a,
          b: e.b,
          mid: e.mid,
          ref: refFor(doc, id, mid, unitDir),
        }
      })
    },

    async step(doc, ids) {
      const recipes = ids.map(id => buildRecipe(doc, id, { includeOwnFillets: true, frame: 'world' }))
      // Send to worker for STEP export
      const worker = ensureWorker()
      const id = `step-${Date.now()}`
      return new Promise<Uint8Array>((resolve, reject) => {
        const handler = (ev: MessageEvent) => {
          const reply = ev.data
          if (reply.id === id) {
            worker.removeEventListener('message', handler)
            if (reply.ok && reply.step) {
              resolve(reply.step)
            } else {
              reject(new Error(reply.error ?? 'step failed'))
            }
          }
        }
        worker.addEventListener('message', handler)
        // Post step request
        // We need to use the pendingMap from client.ts... but it's private.
        // Instead, just use a direct postMessage.
        ;(worker as any).postMessage({ op: 'step', id, recipes })
      })
    },
  }
}

function ensureWorker(): Worker {
  // Reuse the worker from client.ts if available, otherwise create one.
  // The client module manages its own worker, so we need to access it.
  // For simplicity, we'll just use the worker URL directly.
  return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
}

// ---------- Node implementation (direct, no worker) ----------

let _nodeOc: any = null
let _nodeManifold: any = null

/**
 * Create a BrepApi that runs directly in node (no worker).
 * Call `initNodeBrepApi(oc, manifold)` first or pass initialized modules.
 */
export function createNodeBrepApi(
  oc?: any,
  manifold?: any,
): BrepApi {
  if (oc) {
    initCore(oc)
    if (manifold) {
      manifold.setup()
      // replicad needs manifold set up too
      try {
        const R = ((globalThis as any).require as any)?.('replicad')
        if (R) R.setManifold(manifold)
      } catch { /* already set */ }
    }
  }

  return {
    supported(doc, id) {
      return _brepSupport(doc, id)
    },

    mesh(doc, id) {
      const recipe = buildRecipe(doc, id, { includeOwnFillets: true, frame: 'local' })
      const mesh = _buildMesh(recipe)
      return Promise.resolve({
        name: '',
        positions: Array.from(mesh.positions),
        indices: Array.from(mesh.indices),
      })
    },

    edges(doc, id) {
      const recipe = buildRecipe(doc, id, { includeOwnFillets: false, frame: 'local' })
      const edges = _listEdges(recipe)
      // Map EdgeInfo → PickEdge with EdgeRef
      const result: PickEdge[] = edges.map(e => {
        const dir: Vec3 = [e.b[0] - e.a[0], e.b[1] - e.a[1], e.b[2] - e.a[2]]
        const len = Math.sqrt(dir[0] ** 2 + dir[1] ** 2 + dir[2] ** 2)
        const unitDir: Vec3 = len > 1e-12
          ? [dir[0] / len, dir[1] / len, dir[2] / len]
          : [0, 0, 1]
        return {
          index: e.index,
          a: e.a,
          b: e.b,
          mid: e.mid,
          ref: refFor(doc, id, [e.mid[0], e.mid[1], e.mid[2]], unitDir),
        }
      })
      return Promise.resolve(result)
    },

    step(doc, ids) {
      const recipes = ids.map(id => buildRecipe(doc, id, { includeOwnFillets: true, frame: 'world' }))
      const stepData = _exportStep(recipes)
      return Promise.resolve(stepData)
    },
  }
}

// ---------- Re-export types ----------

export { brepStatus, brepBuild, brepEdges } from './client'
export type { BrepStatus } from './client'

/** EdgeRef for a picked edge: ShapeNode mids are normalized by the node size (resize-stable),
 *  GroupNode mids stay in raw local mm — must mirror recipe.ts' denormalization. */
function refFor(doc: Doc, id: string, mid: Vec3, dir: Vec3): EdgeRef {
  const n = doc.nodes[id]
  if (n && n.type === 'shape') {
    const sz = n.size
    return { mid: [mid[0] / sz[0], mid[1] / sz[1], mid[2] / sz[2]], dir }
  }
  return { mid, dir }
}
