// BoolForge v2 evaluation: turn the document into world-space manifolds.
// Groups are union(solid children) - union(hole children). Results are cached
// per node id + content hash; the cache owns the manifold (delete old on
// rebuild). Intermediate manifolds created inside evaluate are deleted.
import * as THREE from 'three'
import { getWasm } from './kernel'
import { SHAPES } from './shapes'
import type { Doc, DocNode, GroupNode, ShapeNode, Vec3 } from '../model/types'

const DEG2RAD = Math.PI / 180

// THREE.Matrix4 (column-major 4x4) → manifold-3d Mat4 (column-major 4x3, 12
// numbers — the last row is ignored).
export function toManifoldMat(m4: THREE.Matrix4): number[] {
  const e = m4.elements
  return [
    e[0], e[1], e[2], e[3],
    e[4], e[5], e[6], e[7],
    e[8], e[9], e[10], e[11],
    e[12], e[13], e[14], e[15],
  ]
}

// Local matrix from a node's transform: rotation (degrees, XYZ Euler) about
// the node's local origin, then translation by position.
export function nodeLocalMatrix(node: DocNode): THREE.Matrix4 {
  const m = new THREE.Matrix4()
  m.makeTranslation(node.transform.position[0], node.transform.position[1], node.transform.position[2])
  const e = new THREE.Euler(
    node.transform.rotation[0] * DEG2RAD,
    node.transform.rotation[1] * DEG2RAD,
    node.transform.rotation[2] * DEG2RAD,
    'XYZ',
  )
  m.multiply(new THREE.Matrix4().makeRotationFromEuler(e))
  return m
}

// World matrix: parent world × local, up the chain (null parentId = root).
export function nodeWorldMatrix(doc: Doc, id: string): THREE.Matrix4 {
  const node = doc.nodes[id]
  if (!node) return new THREE.Matrix4()
  const local = nodeLocalMatrix(node)
  if (node.parentId && doc.nodes[node.parentId]) {
    return nodeWorldMatrix(doc, node.parentId).clone().multiply(local)
  }
  return local
}

// ---------- Cache ----------
// Keyed by node id; stores { hash, manifold } and owns the manifold.
const cache = new Map<string, { hash: string; manifold: any }>()

export function clearEvalCache(): void {
  for (const entry of cache.values()) {
    try {
      entry.manifold.delete()
    } catch {
      // already released; ignore
    }
  }
  cache.clear()
}

// Content hash of a node: JSON of itself, and for groups the recursive hashes
// of its children (ids only, not parentId, so reparenting inside the same
// group content still hits the cache).
function nodeHash(node: DocNode, doc: Doc): string {
  if (node.type === 'shape') {
    return JSON.stringify(node)
  }
  const group = node as GroupNode
  const childHashes = group.children
    .map((cid) => (doc.nodes[cid] ? nodeHash(doc.nodes[cid], doc) : null))
    .filter((h): h is string => h !== null)
  const base = {
    type: node.type,
    transform: node.transform,
    name: node.name,
    color: node.color,
    hole: node.hole,
    hidden: node.hidden,
    children: childHashes,
  }
  return JSON.stringify(base)
}

// ---------- Evaluate ----------

// Geometry in the node's OWN local frame (cached).
export function evaluateLocal(doc: Doc, id: string): any {
  const node = doc.nodes[id]
  if (!node) {
    const empty = emptyManifold(getWasm())
    return empty
  }
  const wasm = getWasm()
  const hash = nodeHash(node, doc)
  const entry = cache.get(id)
  if (entry && entry.hash === hash) return entry.manifold

  if (entry) {
    try {
      entry.manifold.delete()
    } catch {
      // ignore double-delete
    }
    cache.delete(id)
  }

  const manifold = buildLocal(node, doc, wasm)
  cache.set(id, { hash, manifold })
  return manifold
}

function buildLocal(node: DocNode, doc: Doc, wasm: any): any {
  if (node.type === 'shape') {
    const def = SHAPES[(node as ShapeNode).kind]
    if (!def) return emptyManifold(wasm)
    return def.build(wasm, (node as ShapeNode).size, (node as ShapeNode).params, {
      assets: doc.assets,
    })
  }

  // Group: union of non-hole, non-hidden children (each transformed by its
  // local matrix) minus union of hole children (non-hidden). Hidden ignored.
  //
  // MEMORY RULE: manifold-3d union/subtract CONSUME their inputs (they delete
  // them). The cached child manifolds must survive, so clone each child into a
  // fresh manifold via ofMesh(getMesh()) before transforming and feeding it
  // into the union/subtract.
  const solids: any[] = []
  const holes: any[] = []
  const tempMeshes: any[] = []
  for (const cid of (node as GroupNode).children) {
    const child = doc.nodes[cid]
    if (!child || child.hidden) continue
    const cached = evaluateLocal(doc, cid)
    const mesh = cached.getMesh()
    tempMeshes.push(mesh)
    const childGeom = wasm.Manifold.ofMesh(mesh).transform(toManifoldMat(nodeLocalMatrix(child)))
    if (child.hole) holes.push(childGeom)
    else solids.push(childGeom)
  }
  for (const m of tempMeshes) { try { m.delete() } catch { /* ignore */ } }

  let result: any
  if (solids.length > 0) {
    result = ManifoldUnion(wasm, solids)
    // ManifoldUnion returns list[0] unchanged for a single solid (kept); for
    // multiple, union() has already consumed the inputs.
  } else {
    result = emptyManifold(wasm)
  }
  if (holes.length > 0) {
    const holeUnion = ManifoldUnion(wasm, holes)
    result = result.subtract(holeUnion)
    // subtract consumed holeUnion and result's inputs; delete the union result
    // only if it was a separate object (not one of the hole clones kept above).
    try { holeUnion.delete() } catch { /* consumed by subtract */ }
  }
  return result
}

function ManifoldUnion(wasm: any, list: any[]): any {
  if (list.length === 1) return list[0]
  return wasm.Manifold.union(list)
}

function emptyManifold(wasm: any): any {
  return wasm.Manifold.cube([0, 0, 0])
}

// Geometry in world space (not cached — cheap transform of the cached local).
export function evaluateWorld(doc: Doc, id: string): any {
  return evaluateLocal(doc, id).transform(toManifoldMat(nodeWorldMatrix(doc, id)))
}

// World-space bounding box of a node; empty geometry collapses to its position.
export function worldBBox(doc: Doc, id: string): { min: Vec3; max: Vec3 } {
  const node = doc.nodes[id]
  const m = evaluateWorld(doc, id)
  if (!m || m.isEmpty()) {
    const p = node ? node.transform.position : [0, 0, 0]
    return { min: [...p] as Vec3, max: [...p] as Vec3 }
  }
  const bb = m.boundingBox()
  return { min: [bb.min[0], bb.min[1], bb.min[2]], max: [bb.max[0], bb.max[1], bb.max[2]] }
}

// Union of world-space geometry for the given ids. Default: all top-level,
// non-hidden, non-hole nodes — this is what STL export uses.
export function exportManifold(doc: Doc, ids?: string[]): any {
  const wasm = getWasm()
  const idList = ids ?? doc.rootOrder.filter((id) => {
    const n = doc.nodes[id]
    return n && !n.hidden && !n.hole
  })
  const list: any[] = []
  for (const id of idList) {
    const n = doc.nodes[id]
    if (!n) continue
    list.push(evaluateWorld(doc, id))
  }
  if (list.length === 0) return emptyManifold(wasm)
  if (list.length === 1) return list[0]
  return ManifoldUnion(wasm, list)
}
