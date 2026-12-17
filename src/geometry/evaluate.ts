// CanCAD v2 evaluation: turn the document into world-space manifolds.
// Groups are union(solid children) - union(hole children). Results are cached
// per node id + content hash; the cache owns the manifold (delete old on
// rebuild). Intermediate manifolds created inside evaluate are deleted.
import * as THREE from 'three'
import { getWasm } from './kernel'
export { getWasm }
import { SHAPES } from './shapes'
import { sketchPrimsToManifoldSized } from './sketch'
import { getBrepApi, requestBrepMesh } from './brepRouting'
import { shellLocal, blendLocal } from './shellRouting'
import { useShellStore } from './shellStore'
import { useBrepStore } from './brepStore'
import type { Doc, DocNode, GroupNode, MeshAsset, ShapeNode, Vec3 } from '../model/types'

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

// Content hash of a node's LOCAL geometry. The node's own placement / name / color / lock don't
// change its local-frame geometry, so they're excluded — dragging a part (or renaming it) must not
// rebuild expensive geometry (shells, repaired STLs, B-rep meshes). For groups, each child's
// placement and hole/hidden flags DO matter and are included alongside the child's own hash.
function nodeHash(node: DocNode, doc: Doc): string {
  if (node.type === 'shape') {
    const { transform: _t, name: _n, color: _c, locked: _l, parentId: _p, hidden: _h, hole: _o, ...geo } = node as ShapeNode
    return JSON.stringify(geo)
  }
  const group = node as GroupNode
  const children = group.children
    .map((cid) => doc.nodes[cid])
    .filter((c): c is DocNode => !!c)
    .map((c) => ({ t: c.transform, hole: c.hole, hidden: c.hidden, g: nodeHash(c, doc) }))
  return JSON.stringify({ type: 'group', fillets: node.fillets, shell: node.shell, blend: group.blend, children })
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
  const nodeHashStr = nodeHash(node, doc)
  // Filleted nodes depend on the async B-rep result: fold the global version
  // counter into the hash so the cache refreshes exactly when a fillet mesh
  // resolves. Unfilleted nodes keep the plain content hash (zero change).
  // Shelled subtrees likewise depend on the async shell worker (useShellStore.version).
  let hash = subtreeHasFillets(node, doc) ? `${nodeHashStr}|brep:${useBrepStore.getState().version}` : nodeHashStr
  if (subtreeHasShell(node, doc)) hash += `|shell:${useShellStore.getState().version}`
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

// A node whose subtree carries fillets depends on async B-rep results (brepStore.version).
function subtreeHasFillets(node: DocNode, doc: Doc): boolean {
  if (node.fillets?.length) return true
  return node.type === 'group' && node.children.some((c) => !!doc.nodes[c] && subtreeHasFillets(doc.nodes[c], doc))
}

/** Does this subtree depend on the shell worker (a shell, or an organic join — same worker,
 *  same useShellStore version)? */
export function subtreeHasShell(node: DocNode, doc: Doc): boolean {
  if (node.shell && node.shell.thickness > 0) return true
  if (node.type === 'group' && node.blend && node.blend.radius > 0) return true
  return node.type === 'group' && node.children.some((c) => !!doc.nodes[c] && subtreeHasShell(doc.nodes[c], doc))
}

function buildLocal(node: DocNode, doc: Doc, wasm: any): any {
  const base = buildLocalSolid(node, doc, wasm)
  if (!node.shell || !(node.shell.thickness > 0)) return base
  // Shell is applied after fillets, in the node's local frame (geometry/shell.ts), in the shell
  // worker when one is installed (placeholder = the solid until it lands; see shellRouting.ts).
  // The key identifies the base geometry: local content hash (+ B-rep version when filleted).
  let key = nodeHash(node, doc)
  if (subtreeHasFillets(node, doc)) key += `|brep:${useBrepStore.getState().version}`
  const shelled = shellLocal(wasm, key, node.id, base, node.shell)
  if (shelled !== base) base.delete()
  return shelled
}

function buildLocalSolid(node: DocNode, doc: Doc, wasm: any): any {
  // B-rep fillets: if this node has fillets and a B-rep API is wired in, ask
  // for the filleted mesh. When the worker result is not ready yet (or the
  // subtree is unsupported) we fall back to the normal unfilleted geometry —
  // the version counter in the cache hash re-runs this build once it arrives.
  const fillets = node.fillets
  const brepApi = getBrepApi()
  if (fillets && fillets.length > 0 && brepApi && brepApi.supported(doc, node.id).ok) {
    const mesh = requestBrepMesh(doc, node.id)
    if (mesh) return meshToManifold(wasm, mesh)
  }

  if (node.type === 'shape') {
    // Sketch node: extrude the stored 2D profiles (even-odd holes) in the node's
    // local frame, filling `size` — H is the extrusion height, W/D stretch the
    // footprint about the profile bbox center — then the node transform places
    // it in world space like any shape. sketch.height is only a fallback for
    // size[2] (old / hand-written docs).
    const sk = (node as ShapeNode).sketch
    if ((node as ShapeNode).kind === 'sketch' && sk) {
      return sketchPrimsToManifoldSized(wasm, sk.profiles, sk.height, (node as ShapeNode).size)
    }
    const def = SHAPES[(node as ShapeNode).kind]
    if (!def) return emptyManifold(wasm)
    // Fill params missing from older/hand-written docs with the shape's defaults.
    const params = { ...Object.fromEntries(def.params.map((p) => [p.key, p.default])), ...(node as ShapeNode).params }
    return def.build(wasm, (node as ShapeNode).size, params, {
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
    const childGeom = evaluateLocal(doc, cid).transform(toManifoldMat(nodeLocalMatrix(child)))
    if (child.hole) holes.push(childGeom)
    else solids.push(childGeom)
  }

  let result = emptyManifold(wasm)
  if (solids.length > 0) result = ManifoldUnion(wasm, solids)
  // Organic join: add the smooth-union fillet where solid children meet (before holes are cut).
  const blend = (node as GroupNode).blend
  if (blend && blend.radius > 0 && solids.length >= 2) {
    let key = `blend|${nodeHash(node, doc)}`
    if (subtreeHasFillets(node, doc)) key += `|brep:${useBrepStore.getState().version}` // children's fillet meshes
    const fillet = blendLocal(wasm, key, node.id, solids, blend)
    if (fillet) {
      const joined = result.add(fillet)
      fillet.delete()
      result = joined
    }
  }
  if (holes.length > 0) {
    const holeUnion = ManifoldUnion(wasm, holes)
    result = result.subtract(holeUnion)
    holeUnion.delete()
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

// Convert an async B-rep tessellation (MeshAsset) into a manifold-3d Manifold
// in the node's local frame (the worker returns local-frame geometry).
// Non-manifold input (should not happen with OpenCascade output) falls back to
// the convex hull of the points.
function meshToManifold(wasm: any, asset: MeshAsset): any {
  const { Manifold, Mesh } = wasm
  const mesh = new Mesh({
    numProp: 3,
    vertProperties: Float32Array.from(asset.positions),
    triVerts: Uint32Array.from(asset.indices),
  })
  mesh.merge()
  try {
    return new Manifold(mesh)
  } catch (err) {
    console.warn('brepRouting: non-manifold fillet result, falling back to hull:', err)
    const points: Vec3[] = []
    for (let i = 0; i < asset.positions.length; i += 3) {
      points.push([asset.positions[i], asset.positions[i + 1], asset.positions[i + 2]])
    }
    return Manifold.hull(points)
  }
}

// Geometry in world space — returns a NEW manifold the caller must delete() (not cached — cheap transform of the cached local).
export function evaluateWorld(doc: Doc, id: string): any {
  return evaluateLocal(doc, id).transform(toManifoldMat(nodeWorldMatrix(doc, id)))
}

// World-space bounding box of a node; empty geometry collapses to its position.
export function worldBBox(doc: Doc, id: string): { min: Vec3; max: Vec3 } {
  const node = doc.nodes[id]
  const m = evaluateWorld(doc, id) // fresh object — must be freed
  try {
    if (!m || m.isEmpty()) {
      const p = node ? node.transform.position : [0, 0, 0]
      return { min: [...p] as Vec3, max: [...p] as Vec3 }
    }
    const bb = m.boundingBox()
    return { min: [bb.min[0], bb.min[1], bb.min[2]], max: [bb.max[0], bb.max[1], bb.max[2]] }
  } finally {
    m?.delete()
  }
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
  // The caller owns the returned manifold and must delete() it.
  if (list.length === 0) return emptyManifold(wasm)
  if (list.length === 1) return list[0]
  const u = ManifoldUnion(wasm, list)
  for (const m of list) m.delete()
  return u
}

/** Debug helper: number of cached local evaluations. */
export function evalCacheStats(): { entries: number } {
  return { entries: cache.size }
}
