// BoolForge B-rep API — THE CONTRACT between the doc model / UI and the OpenCascade worker.
// Implementations are filled in by tasks; signatures change only with orchestrator approval.
//
// Model: a node with `fillets` (src/model/types.ts FilletFeature[]) is evaluated by OpenCascade:
// its whole subtree is converted to a Recipe (recipe.ts), built in the worker, fillets applied,
// tessellated, and the mesh is fed back into the manifold pipeline as that node's local geometry.
// Nodes without fillets never touch OpenCascade.
import type { Doc, EdgeRef, MeshAsset, Vec3 } from '../model/types'

/** Can this node's subtree be represented as B-rep (all shape kinds supported)? */
export type BrepSupport = { ok: true } | { ok: false; reason: string }

/** One pickable edge of a node (geometry WITHOUT the node's own fillets), node-local frame. */
export interface PickEdge {
  index: number
  a: Vec3
  b: Vec3
  mid: Vec3
  ref: EdgeRef // what to store in FilletFeature.edges.refs when the user picks this edge
}

export interface BrepApi {
  supported(doc: Doc, id: string): BrepSupport
  /** Filleted local-frame mesh of node `id` (subtree + all of its fillets). */
  mesh(doc: Doc, id: string): Promise<MeshAsset>
  /** Pickable edges of node `id` before its own fillets are applied. */
  edges(doc: Doc, id: string): Promise<PickEdge[]>
  /** STEP export of the given top-level nodes (world frame). */
  step(doc: Doc, ids: string[]): Promise<Uint8Array>
}
