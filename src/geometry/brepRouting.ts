// CanCAD — async B-rep routing.
//
// Nodes with `fillets` are evaluated by the OpenCascade worker (BrepApi,
// src/brep/api.ts — dependency-injected, not imported here) instead of the
// manifold pipeline. Because the worker is async, this module keeps:
//   - a result cache keyed by a content hash of the node subtree (including
//     fillets + referenced asset ids, same idea as evaluate.ts's nodeHash)
//   - in-flight request dedupe per hash
//   - a zustand counter (brepStore.version) that bumps when a result arrives,
//     which evaluate.ts folds into its cache hash and sync.ts subscribes to.
//
// Nodes WITHOUT fillets never touch this module.
import type { BrepApi } from '../brep/api'
import type { Doc, DocNode, GroupNode, MeshAsset, ShapeNode } from '../model/types'
import { useBrepStore } from './brepStore'

let api: BrepApi | null = null

/** Inject the real (or fake/test) B-rep implementation. Pass null to disable. */
export function setBrepApi(a: BrepApi | null): void {
  api = a
}

export function getBrepApi(): BrepApi | null {
  return api
}

// ---------- Subtree hashing ----------
// JSON of the subtree nodes (recursive for groups) plus the ids of any
// imported-mesh assets they reference. Written independently of evaluate.ts
// (no private imports); fillets are part of the node JSON so they change the
// hash.

function nodeRefAssets(node: DocNode, ids: Set<string>): void {
  if (node.type === 'shape') {
    const assetId = (node as ShapeNode).params?.assetId
    if (typeof assetId === 'string' && assetId) ids.add(assetId)
  }
  // Group children are traversed by hashNode; only leaf shapes reference assets.
}

/** Content hash of `id`'s subtree, including fillets and referenced assets. */
export function subtreeHash(doc: Doc, id: string): string {
  const assetIds = new Set<string>()

  // Geometry-relevant content only. The ROOT's own placement / name / color don't change its
  // local-frame B-rep mesh — excluding them means dragging a filleted part doesn't re-run OpenCascade.
  const hashNode = (n: DocNode, isRoot: boolean): string => {
    if (n.type === 'shape') {
      nodeRefAssets(n, assetIds)
      const { name: _n, color: _c, locked: _l, transform, ...geo } = n
      return JSON.stringify(isRoot ? geo : { ...geo, transform })
    }
    const group = n as GroupNode
    const childHashes = group.children
      .map((cid) => (doc.nodes[cid] ? hashNode(doc.nodes[cid], false) : null))
      .filter((h): h is string => h !== null)
    return JSON.stringify({
      type: 'group',
      fillets: group.fillets, // group-level fillets change the result
      shell: group.shell,
      blend: group.blend,
      transform: isRoot ? undefined : group.transform,
      hole: group.hole,
      hidden: group.hidden,
      children: childHashes,
    })
  }

  const node = doc.nodes[id]
  if (!node) return ''
  hashNode(node, true)
  return JSON.stringify({
    nodes: hashNode(node, true),
    assets: [...assetIds].sort(),
  })
}

// ---------- Cache + in-flight state ----------

const meshes = new Map<string, MeshAsset>() // hash → filleted mesh
const inFlight = new Map<string, Promise<MeshAsset>>() // hash → pending build

/** Test/debug helper: drop cached results and pending promises. */
export function clearBrepCache(): void {
  meshes.clear()
  inFlight.clear()
}

// ---------- Request pipeline ----------

/**
 * Get the filleted local-frame mesh for node `id`.
 * - Returns the cached MeshAsset immediately if the build already finished.
 * - Otherwise kicks off `api.mesh(doc, id)` (deduped per subtree hash), records
 *   pending/errors in brepStore, bumps `version` on resolve, and returns null
 *   (evaluate.ts falls back to the unfilleted placeholder geometry).
 */
export function requestBrepMesh(doc: Doc, id: string): MeshAsset | null {
  const node = doc.nodes[id]
  const a = api
  if (!node || !a) return null

  const hash = subtreeHash(doc, id)
  const cached = meshes.get(hash)
  if (cached) return cached

  const existing = inFlight.get(hash)
  if (existing) return null

  useBrepStore.getState().setPending(useBrepStore.getState().pending + 1)

  // The promise kept in `inFlight` must stay `Promise<MeshAsset>` (flushBrep
  // awaits it). Errors are recorded here via a separate observer, then the
  // original rejection is re-thrown so awaiters (flushBrep) can see failures.
  const promise = Promise.resolve()
    .then(() => a.mesh(doc, id))
    .then((mesh): MeshAsset => {
      meshes.set(hash, mesh)
      useBrepStore.getState().setPending(useBrepStore.getState().pending - 1)
      useBrepStore.getState().setError(id, null)
      useBrepStore.getState().bumpVersion()
      return mesh
    })
    .catch((err): never => {
      useBrepStore.getState().setPending(useBrepStore.getState().pending - 1)
      useBrepStore.getState().setError(id, err instanceof Error ? err.message : String(err))
      // Bump so evaluate/sync re-run and can surface the error state.
      useBrepStore.getState().bumpVersion()
      throw err
    })
    .finally(() => {
      inFlight.delete(hash)
    })

  inFlight.set(hash, promise)
  // Internal observer: consume the rejection so only flushBrep (which awaits
  // the same promise) sees it; avoids an "unhandled rejection" for the
  // requestBrepMesh pipeline itself.
  promise.catch(() => {})
  return null
}

/**
 * Retry a failed fillet build for node `id`: clear the stored error, drop the
 * cached entry for its current subtree hash, and re-request the mesh.
 */
export function retryBrepMesh(doc: Doc, id: string): void {
  useBrepStore.getState().setError(id, null)
  meshes.delete(subtreeHash(doc, id))
  requestBrepMesh(doc, id)
}

/**
 * Resolve once every node in `doc` that has fillets has a ready (cached) mesh.
 * Nodes currently building are awaited; nodes that failed resolve immediately
 * (their error is in brepStore.errors). Used by export before writing files.
 */
export async function flushBrep(doc: Doc): Promise<void> {
  const a = api
  if (!a) return

  const nodeIds = Object.values(doc.nodes)
    .filter((n) => n.fillets && n.fillets.length > 0)
    .map((n) => n.id)

  const jobs: Promise<unknown>[] = []
  for (const id of nodeIds) {
    const hash = subtreeHash(doc, id)
    if (meshes.has(hash)) continue
    const pending = inFlight.get(hash)
    if (pending) jobs.push(pending)
    else requestBrepMesh(doc, id) // kicks off (or is cached / errored); nothing to await
  }
  await Promise.all(jobs)
}
