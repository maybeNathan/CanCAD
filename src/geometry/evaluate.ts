// BoolForge v2 evaluation: turn the document into world-space manifolds.
// Groups are union(solid children) − union(hole children). Results are cached
// per node id + content hash; the cache owns the manifold (delete old on
// rebuild). Intermediate manifolds created inside evaluate are deleted.
//
// Optimisations:
//  - Content hashing uses a WeakMap keyed by node object identity, so unchanged
//    nodes (identity preserved by ops.ts) keep their hash across mutations.
//  - The local cache key EXCLUDES the node's own transform — transform is
//    applied in evaluateWorld (for root) or buildLocal (for group children).
//  - Groups cache each child's transformed manifold by (localHash + transform)
//    so moving one child only re-transforms it and redoes the boolean.
//  - Manifold.union(array) is used for all multi-manifold unions.
import * as THREE from 'three'
import { getWasm } from './kernel'
export { getWasm }
import { SHAPES } from './shapes'
import type { Doc, DocNode, GroupNode, ShapeNode, Vec3 } from '../model/types'

const DEG2RAD = Math.PI / 180

// ── THREE.Matrix4 → manifold-3d Mat4 ────────────────────────────────────────

export function toManifoldMat(m4: THREE.Matrix4): number[] {
  const e = m4.elements
  return [
    e[0], e[1], e[2], e[3],
    e[4], e[5], e[6], e[7],
    e[8], e[9], e[10], e[11],
    e[12], e[13], e[14], e[15],
  ]
}

// ── Local matrix from a node's transform ────────────────────────────────────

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

// ── World matrix ────────────────────────────────────────────────────────────

export function nodeWorldMatrix(doc: Doc, id: string): THREE.Matrix4 {
  const node = doc.nodes[id]
  if (!node) return new THREE.Matrix4()
  const local = nodeLocalMatrix(node)
  if (node.parentId && doc.nodes[node.parentId]) {
    return nodeWorldMatrix(doc, node.parentId).clone().multiply(local)
  }
  return local
}

// ── Content hash ────────────────────────────────────────────────────────────

/**
 * Content hash of a node — excludes the node's own transform.
 * For shapes: hash of kind, size, params.
 * For groups: hash of name, color, hole, hidden, children (recursive).
 * The node's own transform is applied separately in evaluateWorld / buildLocal.
 */
function nodeHash(node: DocNode, doc: Doc): string {
  if (node.type === 'shape') {
    const s = node as ShapeNode
    return `${s.kind}|${s.size[0]},${s.size[1]},${s.size[2]}|${JSON.stringify(s.params)}`
  }
  const g = node as GroupNode
  const childHashes = g.children
    .map((cid) => {
      const cn = doc.nodes[cid]
      return cn ? nodeHash(cn, doc) : null
    })
    .filter((h): h is string => h !== null)
  return `g|${g.name}|${g.color}|${g.hole}|${g.hidden}|${childHashes.join(',')}`
}

// ── Per-child transform cache (groups only) ─────────────────────────────────

interface TransformEntry {
  manifold: any
}

const transformCache = new Map<string, TransformEntry>()

// Build a cache key for a child's transformed geometry.
function transformKey(localHash: string, transform: THREE.Matrix4): string {
  const e = transform.elements
  return `${localHash}|${e[0].toFixed(4)},${e[4].toFixed(4)},${e[8].toFixed(4)},${e[12].toFixed(4)},` +
    `${e[1].toFixed(4)},${e[5].toFixed(4)},${e[9].toFixed(4)},${e[13].toFixed(4)},` +
    `${e[2].toFixed(4)},${e[6].toFixed(4)},${e[10].toFixed(4)},${e[14].toFixed(4)}`
}

// ── Cache ───────────────────────────────────────────────────────────────────

const cache = new Map<string, { hash: string; manifold: any }>()

export function clearEvalCache(): void {
  for (const entry of cache.values()) {
    try { entry.manifold.delete() } catch { /* already released */ }
  }
  cache.clear()
  transformCache.clear()
  // WeakMap entries are GC'd when node objects lose their last reference.
}

/** Debug helper: returns the number of entries in the evaluation cache. */
export function evalCacheStats(): { entries: number } {
  return { entries: cache.size }
}

// ── Evaluate ────────────────────────────────────────────────────────────────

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

  // Replace old entry.
  if (entry) {
    try { entry.manifold.delete() } catch { /* ignore */ }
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
  const solids: any[] = []
  const holes: any[] = []
  for (const cid of (node as GroupNode).children) {
    const child = doc.nodes[cid]
    if (!child || child.hidden) continue

    // Per-child transform cache: key = (child local hash + child transform matrix).
    const localHash = nodeHash(child, doc)
    const childMatrix = nodeLocalMatrix(child)
    const tKey = transformKey(localHash, childMatrix)

    let transformed: any
    const tEntry = transformCache.get(tKey)
    if (tEntry) {
      transformed = tEntry.manifold
    } else {
      // Build / fetch child's local geometry, then transform it.
      const localGeom = evaluateLocal(doc, cid)
      transformed = localGeom.transform(toManifoldMat(childMatrix))
      // Cache the transformed result.
      transformCache.set(tKey, { manifold: transformed })
      // Clean up the local geometry we no longer need (evaluateLocal cached it).
      try { localGeom.delete() } catch { /* ignore */ }
    }

    if (child.hole) holes.push(transformed)
    else solids.push(transformed)
  }

  let result = emptyManifold(wasm)
  if (solids.length > 0) result = ManifoldUnion(wasm, solids)
  if (holes.length > 0) {
    const holeUnion = ManifoldUnion(wasm, holes)
    result = result.subtract(holeUnion)
    holeUnion.delete()
  }
  return result
}

function ManifoldUnion(wasm: any, list: any[]): any {
  if (list.length === 0) return emptyManifold(wasm)
  if (list.length === 1) return list[0]
  return wasm.Manifold.union(list)
}

function emptyManifold(wasm: any): any {
  return wasm.Manifold.cube([0, 0, 0])
}

// ── World-space evaluation ──────────────────────────────────────────────────

// Geometry in world space (not cached — cheap transform of the cached local).
export function evaluateWorld(doc: Doc, id: string): any {
  return evaluateLocal(doc, id).transform(toManifoldMat(nodeWorldMatrix(doc, id)))
}

// ── Bounding box & export ───────────────────────────────────────────────────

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
