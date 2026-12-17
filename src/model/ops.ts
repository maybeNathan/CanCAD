// CanCAD v2 pure doc ops. Every mutating function takes a Doc and returns a
// NEW Doc.  Frequently-called ops use identity-preserving shallow copies so
// unchanged node objects keep their JS identity — this lets WeakMap-based
// caches in evaluate.ts stay warm across mutations.
import * as THREE from 'three'
import type {
  Doc,
  DocNode,
  GroupNode,
  MeshAsset,
  ParamValue,
  ShapeKind,
  ShapeNode,
  ShellSpec,
  SketchSpec,
  Vec3,
  BlendSpec,
} from './types'
import { newId } from './ids'
import { nodeWorldMatrix } from '../geometry/evaluate'

const DEG2RAD = Math.PI / 180

// Deep clone the whole doc (used for clipboard, undo snapshots, etc.).
function deepClone(doc: Doc): Doc {
  return structuredClone(doc)
}

// Identity-preserving shallow copy: clone only the nodes that need new
// identities, keep everything else pointing at the same objects.
// `touchIds` is the set of node ids whose objects must be new (for mutation
// or removal).  Returns a new Doc whose `nodes` record shares objects with
// `doc.nodes` for ids NOT in `touchIds`.
function shallowCopy(doc: Doc, touchIds: Set<string>): Doc {
  const nodes: Record<string, DocNode> = {}
  for (const [id, n] of Object.entries(doc.nodes)) {
    nodes[id] = touchIds.has(id) ? structuredClone(n) : n
  }
  return { ...doc, nodes }
}

function round3(v: number): number {
  return Math.round(v * 1e9) / 1e9
}

function roundVec(v: Vec3): Vec3 {
  return [round3(v[0]), round3(v[1]), round3(v[2])]
}

function defaultColor(kind: ShapeKind): string {
  switch (kind) {
    case 'box':
      return '#e8562a'
    case 'cylinder':
      return '#2d6cdf'
    case 'sphere':
      return '#18b69e'
    case 'cone':
    case 'pyramid':
      return '#f2a900'
    case 'torus':
    case 'tube':
      return '#8b5cf6'
    default:
      return '#64748b'
  }
}

// Default bounding-box size per kind (matches the shape library defaults).
function defaultSize(kind: ShapeKind): Vec3 {
  switch (kind) {
    case 'box':
      return [15, 15, 10]
    case 'cylinder':
      return [15, 15, 10]
    case 'sphere':
      return [10, 10, 10]
    case 'cone':
      return [15, 15, 15]
    case 'torus':
      return [15, 15, 8]
    case 'wedge':
      return [15, 15, 10]
    case 'pyramid':
      return [15, 15, 15]
    case 'tube':
      return [15, 15, 15]
    case 'halfSphere':
      return [15, 15, 7.5]
    case 'paraboloid':
      return [15, 15, 10]
    case 'roof':
      return [15, 15, 7.5]
    case 'polygon':
      return [15, 15, 10]
    case 'star':
      return [15, 15, 10]
    case 'heart':
      return [15, 15, 5]
    case 'text':
      return [30, 15, 5]
    case 'mesh':
      return [20, 20, 20]
    default:
      return [15, 15, 10]
  }
}

function labelFor(kind: ShapeKind): string {
  switch (kind) {
    case 'halfSphere':
      return 'Half Sphere'
    case 'paraboloid':
      return 'Paraboloid'
    default:
      return kind[0].toUpperCase() + kind.slice(1)
  }
}

function runningNumber(doc: Doc, baseName: string): number {
  let max = 0
  for (const n of Object.values(doc.nodes)) {
    if (n.name === baseName) continue
    const m = n.name.match(/^(.*?)\s+(\d+)$/)
    if (m && m[1] === baseName) max = Math.max(max, parseInt(m[2], 10))
  }
  return max + 1
}

// ---------- queries ----------

export function getChildren(doc: Doc, parentId: string | null): string[] {
  if (parentId === null) return [...doc.rootOrder]
  const g = doc.nodes[parentId]
  return g && g.type === 'group' ? [...(g as GroupNode).children] : []
}

export interface Clipboard {
  nodes: Record<string, DocNode>
  roots: string[]
  // Mesh assets referenced by mesh nodes in the clipboard.
  assets: Record<string, MeshAsset>
}

// Deep copy of nodes + all descendants (for the clipboard).
// Also collects mesh assets referenced by any mesh node in the subtree.
export function collectSubtree(doc: Doc, ids: string[]): Clipboard {
  const nodes: Record<string, DocNode> = {}
  const seen = new Set<string>()
  const roots: string[] = []
  const assets: Record<string, MeshAsset> = {}
  const collectAsset = (node: DocNode): void => {
    if (node.type === 'shape' && node.kind === 'mesh') {
      const assetId = (node as ShapeNode).params.assetId
      if (typeof assetId === 'string' && doc.assets[assetId]) {
        assets[assetId] = doc.assets[assetId]
      }
    }
  }
  const walk = (id: string): void => {
    if (seen.has(id)) return
    const n = doc.nodes[id]
    if (!n) return
    seen.add(id)
    nodes[id] = structuredClone(n)
    collectAsset(n)
    if (n.type === 'group') {
      for (const cid of n.children) walk(cid)
    }
  }
  for (const id of ids) {
    if (!doc.nodes[id]) continue
    walk(id)
    roots.push(id)
  }
  return { nodes, roots, assets }
}

// ---------- mutations ----------

export interface AddShapeInit {
  kind: ShapeKind
  size?: Vec3
  params?: Record<string, ParamValue>
  color?: string
  name?: string
  transform?: Partial<Pick<ShapeNode['transform'], 'position' | 'rotation'>> & Partial<ShapeNode['transform']>
  hole?: boolean
  /** Sketch payload — only meaningful for kind 'sketch'. */
  sketch?: SketchSpec
}

export function addShape(
  doc: Doc,
  init: AddShapeInit,
): { doc: Doc; id: string } {
  const id = newId('n')
  const kind = init.kind
  const baseName = init.name ?? `${labelFor(kind)} ${runningNumber(doc, labelFor(kind))}`
  const node: ShapeNode = {
    id,
    name: baseName,
    parentId: null,
    type: 'shape',
    kind,
    size: init.size ?? defaultSize(kind),
    params: init.params ?? {},
    transform: {
      position: roundVec(init.transform?.position ?? [0, 0, 0]),
      rotation: roundVec(init.transform?.rotation ?? [0, 0, 0]),
    },
    color: init.color ?? defaultColor(kind),
    hole: init.hole ?? false,
    hidden: false,
    locked: false,
    sketch: init.sketch,
  }
  // addShape only adds a new node — no existing nodes need new identity.
  const d = { ...doc, nodes: { ...doc.nodes }, rootOrder: [...doc.rootOrder] }
  d.nodes[id] = node
  d.rootOrder.push(id)
  return { doc: d, id }
}

export type NodePatch = Partial<Omit<DocNode, 'id' | 'type' | 'parentId'>> & {
  transform?: Partial<DocNode['transform']> | DocNode['transform']
  /** Sketch payload — applies to shape nodes with kind 'sketch' (height edits, re-draws). */
  sketch?: SketchSpec
  /** Node size (bbox) — sketch re-edit replaces it with the new profile extent. */
  size?: Vec3
}

function applyTransformPatch(cur: DocNode['transform'], patch: NodePatch['transform']): void {
  if (!patch) return
  if ('position' in patch && patch.position) cur.position = [...patch.position] as Vec3
  if ('rotation' in patch && patch.rotation) cur.rotation = [...patch.rotation] as Vec3
}

// Shallow merge. patch.transform may be a full Transform or a partial
// { position?, rotation? }; partials merge field-wise, full ones replace.
// Identity-preserving: only the touched node gets a new object.
export function updateNode(doc: Doc, id: string, patch: NodePatch): Doc {
  const d = shallowCopy(doc, new Set([id]))
  const n = d.nodes[id]
  if (!n) return d
  const { transform, ...rest } = patch
  Object.assign(n, rest)
  applyTransformPatch(n.transform, transform)
  return d
}

// Deletes nodes + all descendants; cleans up rootOrder and parents' children.
// Identity-preserving: only removed nodes + their parent groups get new objects.
export function deleteNodes(doc: Doc, ids: string[]): Doc {
  const remove = new Set<string>()
  for (const id of ids) {
    const n = doc.nodes[id]
    if (!n) continue
    const stack = [id]
    while (stack.length) {
      const cur = stack.pop() as string
      if (remove.has(cur)) continue
      const node = doc.nodes[cur]
      if (!node) continue
      remove.add(cur)
      if (node.type === 'group') stack.push(...node.children)
    }
  }
  if (remove.size === 0) return doc
  // Touch the removed nodes and any parent groups that need their children list updated.
  const touched = new Set(remove)
  for (const n of Object.values(doc.nodes)) {
    if (n.type === 'group' && n.children.some((cid) => remove.has(cid))) {
      touched.add(n.id)
    }
  }
  const d = shallowCopy(doc, touched)
  for (const id of remove) delete d.nodes[id]
  d.rootOrder = d.rootOrder.filter((id) => !remove.has(id))
  for (const n of Object.values(d.nodes)) {
    if (n.type === 'group') n.children = n.children.filter((cid) => !remove.has(cid))
  }
  return d
}

// Deep-copies the given nodes (groups include their whole subtree, remapped to
// fresh ids). Copies are appended at the END of the same parent's order with
// `offset` added to position. Returns the original ids mapped to new ids.
// Identity-preserving: only duplicated nodes + their parents get new objects.
// `offset` shifts the subtree ONCE in world space: it is applied only to the
// top-level duplicated node(s), never to group children — children are
// positioned relative to their group, and the group copy already carries the
// offset (adding it to children too would double-shift them in world space).
export function duplicateNodes(
  doc: Doc,
  ids: string[],
  offset: Vec3 = [0, 0, 0],
): { doc: Doc; ids: Record<string, string> } {
  // Collect all node ids that will be duplicated (including subtree descendants).
  const dupIds = new Set<string>()
  const walk = (id: string): void => {
    const n = doc.nodes[id]
    if (!n || dupIds.has(id)) return
    dupIds.add(id)
    if (n.type === 'group') {
      for (const cid of (n as GroupNode).children) walk(cid)
    }
  }
  for (const id of ids) walk(id)

  // Touch the parents that will receive new children.
  const touched = new Set(dupIds)
  for (const id of ids) {
    const src = doc.nodes[id]
    if (src?.parentId) touched.add(src.parentId)
  }

  const d = shallowCopy(doc, touched)
  const map: Record<string, string> = {}
  const copyNode = (id: string, parentNewId: string | null, applyOffset: boolean): string => {
    const src = d.nodes[id]
    if (!src) throw new Error(`duplicateNodes: missing node ${id}`)
    const freshId = newId('n')
    map[id] = freshId
    const copy = structuredClone(src) as DocNode
    copy.id = freshId
    copy.parentId = parentNewId
    if (applyOffset) {
      copy.transform.position = roundVec([
        copy.transform.position[0] + offset[0],
        copy.transform.position[1] + offset[1],
        copy.transform.position[2] + offset[2],
      ])
    }
    d.nodes[freshId] = copy
    if (copy.type === 'group') {
      // Children keep their relative positions: the group copy already got the offset.
      copy.children = (src as GroupNode).children.map((cid) => copyNode(cid, freshId, false))
    }
    return freshId
  }

  for (const id of ids) {
    const src = d.nodes[id]
    if (!src) continue
    if (src.parentId === null) d.rootOrder.push(copyNode(id, null, true))
    else {
      const parent = d.nodes[src.parentId]
      if (parent && parent.type === 'group') parent.children.push(copyNode(id, parent.id, true))
    }
  }
  return { doc: d, ids: map }
}

// Groups nodes that share one parent. New group: color of first child, hole
// false, name 'Group N', position = mean(x,y) + min(z) of children, rotation 0.
// Children become relative (child.pos − group.pos). The group takes the slot of
// the first child in the parent's order.
// Identity-preserving: only the new group + moved children + parent group get new objects.
export function groupNodes(doc: Doc, ids: string[]): { doc: Doc; id: string } {
  const nodes = ids.map((id) => doc.nodes[id])
  if (nodes.some((n) => !n)) throw new Error('groupNodes: unknown node id')
  const parentId = nodes[0].parentId
  if (nodes.some((n) => n.parentId !== parentId)) {
    throw new Error('groupNodes: ids must share the same parent')
  }

  const gid = newId('g')
  let maxN = 0
  for (const n of Object.values(doc.nodes)) {
    const m = n.name.match(/^Group (\d+)$/)
    if (m) maxN = Math.max(maxN, parseInt(m[1], 10))
  }
  const group: GroupNode = {
    id: gid,
    name: `Group ${maxN + 1}`,
    parentId,
    type: 'group',
    children: [],
    transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
    color: nodes[0].color,
    hole: false,
    hidden: false,
    locked: false,
  }

  // Group origin: average x,y; min z.
  const n = nodes.length
  let sx = 0
  let sy = 0
  let zMin = Infinity
  for (const node of nodes) {
    sx += node.transform.position[0]
    sy += node.transform.position[1]
    zMin = Math.min(zMin, node.transform.position[2])
  }
  group.transform.position = roundVec([sx / n, sy / n, zMin])

  // Touch: new group + children being reparented + parent group.
  const touched = new Set<string>()
  touched.add(gid)
  for (const id of ids) touched.add(id)
  if (parentId) touched.add(parentId)

  const d = shallowCopy(doc, touched)
  d.nodes[gid] = group

  // Children: reparent and make relative to the group.
  for (const node of nodes) {
    const nodeRef = d.nodes[node.id]
    nodeRef.parentId = gid
    nodeRef.transform.position = roundVec([
      node.transform.position[0] - group.transform.position[0],
      node.transform.position[1] - group.transform.position[1],
      node.transform.position[2] - group.transform.position[2],
    ])
    group.children.push(node.id)
  }

  // Insert the group at the first child's slot in the parent's order.
  if (parentId === null) {
    const idx = d.rootOrder.indexOf(nodes[0].id)
    d.rootOrder.splice(idx === -1 ? d.rootOrder.length : idx, 1, gid)
    for (const id of ids) {
      if (id !== nodes[0].id) d.rootOrder = d.rootOrder.filter((r) => r !== id)
    }
  } else {
    const parent = d.nodes[parentId]
    if (!parent || parent.type !== 'group') throw new Error('groupNodes: parent is not a group')
    const idx = parent.children.indexOf(nodes[0].id)
    parent.children.splice(idx === -1 ? parent.children.length : idx, 1, gid)
    for (const id of ids) {
      if (id !== nodes[0].id) parent.children = parent.children.filter((c) => c !== id)
    }
  }
  return { doc: d, id: gid }
}

// Euler (degrees, XYZ) → THREE.Quaternion.
export function eulerToQuat(rotation: Vec3): THREE.Quaternion {
  const e = new THREE.Euler(rotation[0] * DEG2RAD, rotation[1] * DEG2RAD, rotation[2] * DEG2RAD, 'XYZ')
  return new THREE.Quaternion().setFromEuler(e)
}

// Quaternion → Euler (degrees, XYZ).
export function quatToEuler(q: THREE.Quaternion): Vec3 {
  const e = new THREE.Euler().setFromQuaternion(q, 'XYZ')
  return roundVec([e.x / DEG2RAD, e.y / DEG2RAD, e.z / DEG2RAD])
}

// Inverse of groupNodes: children are re-inserted into the group's parent at
// the group's index with world-baked transforms (position = groupPos + R·rel;
// rotation = Euler(Q_group · Q_child)).
// Identity-preserving: only the removed group + children + parent group get new objects.
export function ungroupNode(doc: Doc, id: string): Doc {
  const group = doc.nodes[id]
  if (!group || group.type !== 'group') return doc
  const parentId = group.parentId
  const R = eulerToQuat(group.transform.rotation)
  const gp = group.transform.position

  const newChildren: string[] = []
  for (const cid of group.children) {
    if (doc.nodes[cid]) newChildren.push(cid)
  }

  // Touch: removed group + children + parent group.
  const touched = new Set<string>([id, ...newChildren])
  if (parentId) touched.add(parentId)

  const d = shallowCopy(doc, touched)
  const dGroup = d.nodes[id]
  if (!dGroup) return d

  // Splice children in at the group's index in the parent's order.
  if (parentId === null) {
    const idx = d.rootOrder.indexOf(id)
    d.rootOrder.splice(idx === -1 ? d.rootOrder.length : idx, 1, ...newChildren)
  } else {
    const parent = d.nodes[parentId]
    if (parent && parent.type === 'group') {
      const idx = parent.children.indexOf(id)
      parent.children.splice(idx === -1 ? parent.children.length : idx, 1, ...newChildren)
    }
  }

  // Bake the group transform into each child and reparent.
  for (const cid of newChildren) {
    const child = d.nodes[cid]
    if (!child) continue
    const v = new THREE.Vector3(...child.transform.position).applyQuaternion(R)
    child.transform.position = roundVec([gp[0] + v.x, gp[1] + v.y, gp[2] + v.z])
    const q = R.clone().multiply(eulerToQuat(child.transform.rotation))
    child.transform.rotation = quatToEuler(q)
    child.parentId = parentId
  }
  delete d.nodes[id]
  return d
}

export function setHole(doc: Doc, ids: string[], hole: boolean): Doc {
  const touched = new Set(ids)
  const d = shallowCopy(doc, touched)
  for (const id of ids) {
    const n = d.nodes[id]
    if (n) n.hole = hole
  }
  return d
}

// Sets (or clears with `undefined`) the shell/hollow spec on the given nodes.
// Applied in local frame after fillets; see ShellSpec in types.ts.
export function setShell(doc: Doc, ids: string[], spec: ShellSpec | undefined): Doc {
  const touched = new Set(ids)
  const d = shallowCopy(doc, touched)
  for (const id of ids) {
    const n = d.nodes[id]
    if (!n) continue
    if (spec === undefined) {
      if ('shell' in n) delete (n as { shell?: unknown }).shell
    } else {
      n.shell = { thickness: spec.thickness, open: spec.open }
    }
  }
  return d
}

// Organic join on groups (one undo step via the store). Non-groups are ignored.
export function setBlend(doc: Doc, ids: string[], spec: BlendSpec | undefined): Doc {
  const groups = ids.filter((id) => doc.nodes[id]?.type === 'group')
  if (groups.length === 0) return doc
  const d = shallowCopy(doc, new Set(groups))
  for (const id of groups) {
    const g = d.nodes[id] as GroupNode
    if (spec === undefined) delete g.blend
    else g.blend = { radius: spec.radius }
  }
  return d
}

// Toggles params.mirrorX/Y/Z on shapes. For groups: recurse into children and
// negate each direct child's relative position on the mirrored axis.
// Identity-preserving: only touched nodes get new objects.
export function mirrorNodes(doc: Doc, ids: string[], axis: 0 | 1 | 2): Doc {
  const touched = new Set<string>()
  const walk = (id: string): void => {
    const n = doc.nodes[id]
    if (!n || touched.has(id)) return
    touched.add(id)
    if (n.type === 'group') {
      for (const cid of (n as GroupNode).children) walk(cid)
    }
  }
  for (const id of ids) walk(id)

  const d = shallowCopy(doc, touched)
  const key = (['mirrorX', 'mirrorY', 'mirrorZ'] as const)[axis]
  const walkMut = (id: string): void => {
    const n = d.nodes[id]
    if (!n) return
    if (n.type === 'shape') {
      const cur = (n as ShapeNode).params[key]
      if (typeof cur === 'boolean') {
        ;(n as ShapeNode).params[key] = !cur
      } else {
        ;(n as ShapeNode).params[key] = true
      }
      return
    }
    const g = n as GroupNode
    for (const cid of g.children) {
      const child = d.nodes[cid]
      if (!child) continue
      child.transform.position[axis] = -child.transform.position[axis]
      walkMut(cid)
    }
  }
  for (const id of ids) walkMut(id)
  return d
}

interface BBox {
  min: Vec3
  max: Vec3
}

// Shifts each node on `axis` so its world bbox min/center/max lines up with the
// combined bbox of all given nodes.
// Identity-preserving: only the aligned nodes get new objects.
export function alignNodes(
  doc: Doc,
  ids: string[],
  axis: 0 | 1 | 2,
  mode: 'min' | 'center' | 'max',
  bboxes: Record<string, BBox>,
): Doc {
  let lo = Infinity
  let hi = -Infinity
  for (const id of ids) {
    const b = bboxes[id]
    if (!b || !doc.nodes[id]) continue
    lo = Math.min(lo, b.min[axis])
    hi = Math.max(hi, b.max[axis])
  }
  if (!isFinite(lo) || !isFinite(hi)) return doc
  const touched = new Set(ids)
  const d = shallowCopy(doc, touched)
  for (const id of ids) {
    const n = d.nodes[id]
    const b = bboxes[id]
    if (!n || !b) continue
    const cur =
      mode === 'min' ? b.min[axis] : mode === 'max' ? b.max[axis] : (b.min[axis] + b.max[axis]) / 2
    const target = mode === 'min' ? lo : mode === 'max' ? hi : (lo + hi) / 2
    n.transform.position[axis] = round3(n.transform.position[axis] + (target - cur))
  }
  return d
}

// Evenly spaces 3+ nodes along `axis`, keeping the first and last (by bbox
// center on `axis`) in place.
// - 'centers': centers land on equal steps between the first and last centers.
// - 'gaps':    equal empty space between consecutive bboxes ((last.max −
//              first.min − Σwidths) / (n−1)); a negative gap (overlapping
//              objects) is applied as-is.
// Nodes are moved by shifting transform.position[axis] by the delta of their
// world bbox, so rotated nodes and groups work via their world bboxes.
// Identity-preserving: only the distributed nodes get new objects.
// Fewer than 3 nodes (with bboxes) → returns the doc unchanged.
/** Gap used when Distribute has to spread overlapping parts apart (mm). */
export const DISTRIBUTE_SPREAD_GAP = 5

export function distributeNodes(
  doc: Doc,
  ids: string[],
  axis: 0 | 1 | 2,
  mode: 'centers' | 'gaps',
  bboxes: Record<string, BBox>,
): Doc {
  const items = ids
    .filter((id) => doc.nodes[id] && bboxes[id])
    .map((id) => ({ id, b: bboxes[id], center: (bboxes[id].min[axis] + bboxes[id].max[axis]) / 2 }))
  if (items.length < 3) return doc
  const sorted = [...items].sort((p, q) => p.center - q.center)
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  const touched = new Set(sorted.map((it) => it.id))
  const d = shallowCopy(doc, touched)
  const width = (it: (typeof sorted)[number]) => it.b.max[axis] - it.b.min[axis]

  // 1. Normal distribution: the outermost two stay put, the rest are spaced between them.
  const delta = new Map<string, number>(sorted.map((it) => [it.id, 0]))
  if (mode === 'centers') {
    const step = (last.center - first.center) / (sorted.length - 1)
    sorted.forEach((it, i) => delta.set(it.id, first.center + i * step - it.center))
  } else {
    const totalW = sorted.reduce((acc, it) => acc + width(it), 0)
    const gap = (last.b.max[axis] - first.b.min[axis] - totalW) / (sorted.length - 1)
    // chain from the first part so every consecutive pair has exactly `gap` between them
    let edge = first.b.max[axis]
    for (let i = 1; i < sorted.length - 1; i++) {
      const it = sorted[i]
      delta.set(it.id, edge + gap - it.b.min[axis])
      edge = edge + gap + width(it)
    }
  }

  // 2. If that leaves parts colliding (their boxes overlap in all three axes — e.g. parts that
  //    were stacked or clustered), there was no room between the ends: spread them out instead,
  //    chaining from the first part with DISTRIBUTE_SPREAD_GAP between neighbours.
  const moved = sorted.map((it) => {
    const dv = delta.get(it.id) ?? 0
    const min = [...it.b.min] as Vec3, max = [...it.b.max] as Vec3
    min[axis] += dv; max[axis] += dv
    return { min, max }
  })
  const eps = 1e-6
  const collide = moved.some((p, i) => moved.some((q, j) => j > i && [0, 1, 2].every((k) => p.min[k] < q.max[k] - eps && q.min[k] < p.max[k] - eps)))
  if (collide) {
    let edge = first.b.max[axis]
    for (let i = 1; i < sorted.length; i++) {
      const it = sorted[i]
      delta.set(it.id, edge + DISTRIBUTE_SPREAD_GAP - it.b.min[axis])
      edge = edge + DISTRIBUTE_SPREAD_GAP + width(it)
    }
  }

  for (const it of sorted) {
    const dv = delta.get(it.id) ?? 0
    if (dv !== 0) d.nodes[it.id].transform.position[axis] = round3(d.nodes[it.id].transform.position[axis] + dv)
  }
  return d
}

// Shifts each node in z so its world bbox touches the workplane (min z = 0).
// Identity-preserving: only the dropped nodes get new objects.
export function dropToWorkplane(doc: Doc, ids: string[], bboxes: Record<string, BBox>): Doc {
  const touched = new Set(ids)
  const d = shallowCopy(doc, touched)
  for (const id of ids) {
    const n = d.nodes[id]
    const b = bboxes[id]
    if (!n || !b) continue
    n.transform.position[2] = round3(n.transform.position[2] - b.min[2])
  }
  return d
}

// Inserts clipboard copies with fresh ids at top level, offset from origin.
// Identity-preserving: only existing top-level parents that need rootOrder updates.
// Also merges clipboard mesh assets into the target doc (preferring existing).
export function pasteSubtree(doc: Doc, clip: Clipboard, offset: Vec3 = [0, 0, 0]): { doc: Doc; ids: string[] } {
  // pasteSubtree adds new nodes at top level — no existing nodes need new identity.
  const d = { ...doc, nodes: { ...doc.nodes }, rootOrder: [...doc.rootOrder], assets: { ...clip.assets, ...doc.assets } }
  const map: Record<string, string> = {}
  for (const rid of clip.roots) {
    const src = clip.nodes[rid]
    if (!src) continue
    const newIdRoot = newId('n')
    map[rid] = newIdRoot
    const copy = structuredClone(src) as DocNode
    copy.id = newIdRoot
    copy.parentId = null
    copy.transform.position = roundVec([
      copy.transform.position[0] + offset[0],
      copy.transform.position[1] + offset[1],
      copy.transform.position[2] + offset[2],
    ])
    d.nodes[newIdRoot] = copy
    d.rootOrder.push(newIdRoot)
    if (copy.type === 'group') {
      copy.children = (src as GroupNode).children.map((cid) => {
        const childSrc = clip.nodes[cid]
        if (!childSrc) return cid
        const newChild = newId('n')
        map[cid] = newChild
        const ccopy = structuredClone(childSrc) as DocNode
        ccopy.id = newChild
        ccopy.parentId = newIdRoot
        d.nodes[newChild] = ccopy
        return newChild
      })
      for (const cid of copy.children) {
        const child = d.nodes[cid]
        if (!child) continue
        if (map[child.parentId ?? ''] && child.parentId !== newIdRoot) {
          child.parentId = map[child.parentId]
        }
      }
    }
  }
  return { doc: d, ids: clip.roots.map((r) => map[r]).filter(Boolean) }
}

// ── Smart repeat-duplicate (Ctrl+D) ─────────────────────────────────────────

/**
 * Repeated duplicate: given source nodes and their previous copies,
 * computes the transform delta (position + rotation) from source to copy,
 * then applies the SAME delta to the source to produce new copies.
 *
 * This makes duplicate → move → duplicate → move produce evenly-spaced
 * copies, just like Tinkercad's "duplicate and repeat".
 *
 * Returns the new doc with fresh copy ids appended.
 */
export function repeatDuplicate(
  doc: Doc,
  sourceIds: string[],
  copyIds: string[],
): { doc: Doc; ids: Record<string, string> } {
  // Build a map from source id → copy id for delta computation.
  const pairMap = new Map<string, string>()
  for (let i = 0; i < sourceIds.length; i++) {
    pairMap.set(sourceIds[i], copyIds[i])
  }

  // Compute the per-node transform delta: copyPos − sourcePos, copyRot − sourceRot.
  const deltas: Record<string, { posDelta: Vec3; rotDelta: Vec3 }> = {}
  for (const sid of sourceIds) {
    const src = doc.nodes[sid]
    const cid = pairMap.get(sid)
    if (!src || !cid || !doc.nodes[cid]) continue
    const copy = doc.nodes[cid]
    deltas[sid] = {
      posDelta: [
        copy.transform.position[0] - src.transform.position[0],
        copy.transform.position[1] - src.transform.position[1],
        copy.transform.position[2] - src.transform.position[2],
      ],
      rotDelta: [
        copy.transform.rotation[0] - src.transform.rotation[0],
        copy.transform.rotation[1] - src.transform.rotation[1],
        copy.transform.rotation[2] - src.transform.rotation[2],
      ],
    }
  }

  // duplicateNodes is identity-preserving, so it keeps unchanged nodes intact.
  const { doc: d2, ids: map } = duplicateNodes(doc, sourceIds, [0, 0, 0])

  // Apply the delta to the newly created copies.
  for (const sid of sourceIds) {
    const newId = map[sid]
    if (!newId || !d2.nodes[newId]) continue
    const delta = deltas[sid]
    if (!delta) continue
    const node = d2.nodes[newId]
    // New position = previous copy position + delta
    const prevCopy = doc.nodes[pairMap.get(sid) ?? '']
    const prevPos = prevCopy?.transform.position ?? node.transform.position
    node.transform.position = roundVec([
      prevPos[0] + delta.posDelta[0],
      prevPos[1] + delta.posDelta[1],
      prevPos[2] + delta.posDelta[2],
    ])
    const prevRot = prevCopy?.transform.rotation ?? node.transform.rotation
    node.transform.rotation = roundVec([
      prevRot[0] + delta.rotDelta[0],
      prevRot[1] + delta.rotDelta[1],
      prevRot[2] + delta.rotDelta[2],
    ])
  }

  return { doc: d2, ids: map }
}

// ── Proportional scale of nodes ─────────────────────────────────────────────

/**
 * Scale each node in `ids` about a world-space pivot point.
 * - Position: p → pivot + (p − pivot) × factor
 * - Size: multiplied per axis (exact for 0° Z rotation; for other
 *   rotations the size scaling is approximate — we multiply uniformly
 *   by the geometric mean of factor and leave a comment).
 * - GroupNode: recurse into children with the factor applied in the
 *   group's local frame (children positions scaled relative to the
 *   group origin, sizes scaled).
 */
export function scaleNodes(
  doc: Doc,
  ids: string[],
  factor: Vec3,
  pivot: Vec3,
): Doc {
  // First pass: collect all touched ids (shapes being scaled + their ancestor groups).
  const touched = new Set<string>()
  const collectTouched = (id: string): void => {
    const n = doc.nodes[id]
    if (!n || touched.has(id)) return
    touched.add(id)
    if (n.type === 'group') {
      for (const cid of (n as GroupNode).children) collectTouched(cid)
    }
  }
  for (const id of ids) collectTouched(id)

  const d = shallowCopy(doc, touched)

  const scaleNode = (id: string): void => {
    const node = d.nodes[id]
    if (!node) return

    if (node.type === 'shape') {
      const s = node as ShapeNode
      s.transform.position = roundVec([
        pivot[0] + (s.transform.position[0] - pivot[0]) * factor[0],
        pivot[1] + (s.transform.position[1] - pivot[1]) * factor[1],
        pivot[2] + (s.transform.position[2] - pivot[2]) * factor[2],
      ])
      const r = s.transform.rotation
      const rotated = r[0] !== 0 || r[1] !== 0 || r[2] !== 0
      if (rotated) {
        const geomMean = Math.cbrt(factor[0] * factor[1] * factor[2])
        s.size = roundVec([s.size[0] * geomMean, s.size[1] * geomMean, s.size[2] * geomMean])
      } else {
        s.size = roundVec([s.size[0] * factor[0], s.size[1] * factor[1], s.size[2] * factor[2]])
      }
    } else {
      const g = node as GroupNode
      const gWorldMat = nodeWorldMatrix(d, g.id)
      const pivotLocalVec3 = new THREE.Vector3(...pivot).applyMatrix4(gWorldMat.clone().invert())
      const pivotLocal: Vec3 = [pivotLocalVec3.x, pivotLocalVec3.y, pivotLocalVec3.z]

      for (const cid of g.children) {
        const child = d.nodes[cid]
        if (!child) continue

        if (child.type === 'group') {
          scaleGroupNode(cid, factor, pivotLocal)
        } else {
          const sh = child as ShapeNode
          sh.transform.position = roundVec([
            pivotLocal[0] + (sh.transform.position[0] - pivotLocal[0]) * factor[0],
            pivotLocal[1] + (sh.transform.position[1] - pivotLocal[1]) * factor[1],
            pivotLocal[2] + (sh.transform.position[2] - pivotLocal[2]) * factor[2],
          ])
          const rotated = sh.transform.rotation.some((v: number) => v !== 0)
          if (rotated) {
            const geomMean = Math.cbrt(factor[0] * factor[1] * factor[2])
            sh.size = roundVec([sh.size[0] * geomMean, sh.size[1] * geomMean, sh.size[2] * geomMean])
          } else {
            sh.size = roundVec([sh.size[0] * factor[0], sh.size[1] * factor[1], sh.size[2] * factor[2]])
          }
        }
      }
    }
  }

  const scaleGroupNode = (gid: string, factor: Vec3, pivotLocal: Vec3): void => {
    const g = d.nodes[gid]
    if (!g || g.type !== 'group') return

    for (const cid of g.children) {
      const child = d.nodes[cid]
      if (!child) continue

      if (child.type === 'group') {
        scaleGroupNode(cid, factor, pivotLocal)
      } else {
        const sh = child as ShapeNode
        sh.transform.position = roundVec([
          pivotLocal[0] + (sh.transform.position[0] - pivotLocal[0]) * factor[0],
          pivotLocal[1] + (sh.transform.position[1] - pivotLocal[1]) * factor[1],
          pivotLocal[2] + (sh.transform.position[2] - pivotLocal[2]) * factor[2],
        ])
        const rotated = sh.transform.rotation.some((v: number) => v !== 0)
        if (rotated) {
          const geomMean = Math.cbrt(factor[0] * factor[1] * factor[2])
          sh.size = roundVec([sh.size[0] * geomMean, sh.size[1] * geomMean, sh.size[2] * geomMean])
        } else {
          sh.size = roundVec([sh.size[0] * factor[0], sh.size[1] * factor[1], sh.size[2] * factor[2]])
        }
      }
    }
  }

  for (const id of ids) {
    scaleNode(id)
  }

  return d
}
// ── Linear & circular patterns ─────────────────────────────────────────────

/** Pattern spec for patternNodes(). `count` INCLUDES the original selection
 *  (count 3 = original + 2 copies).
 *  Linear: copies step `spacing` mm along `axis` (applied in the frame of the
 *  selected node, like duplicateNodes).
 *  Circular: copies are rotated around the Z axis through `center` by a total
 *  sweep of `angle` degrees; a full 360° uses count steps (no duplicate lands
 *  on 0°), a partial angle uses count-1 steps. Copy orientation follows the
 *  circle (world-Z pre-rotation), so radial parts stay radial.
 *  v1 limitations: patterns duplicate the selection as plain nodes (not a
 *  parametric pattern node); circular is around Z only. */
export interface PatternSpec {
  mode: 'linear' | 'circular'
  count: number
  axis?: 0 | 1 | 2 // linear, default 0 (X)
  spacing?: number // linear, mm between copies, default 10
  center?: Vec3 // circular, default [0, 0, 0]
  angle?: number // circular, total sweep in degrees, default 360
}

export const PATTERN_MAX_COUNT = 100

/** Round to 1e-6 like roundVec, and normalize -0 to 0 so the doc stays
 *  JSON-stable (JSON.stringify(-0) is "0", which would break round-trips). */
function patternRound(v: Vec3): Vec3 {
  return v.map((x) => {
    const r = Math.round(x * 1e6) / 1e6
    return r === 0 ? 0 : r
  }) as Vec3
}

export function patternNodes(
  doc: Doc,
  ids: string[],
  spec: PatternSpec,
): { doc: Doc; ids: string[] } {
  const count = Math.min(PATTERN_MAX_COUNT, Math.round(spec.count ?? 0))
  if (ids.length === 0 || !Number.isFinite(count) || count < 2) return { doc, ids: [] }

  let d = doc
  const created: string[] = []

  // Duplicate with ZERO offset, then transform the copies ourselves:
  // duplicateNodes adds its offset to group children too (in the children's
  // local frame), which double-shifts a group in world space. Patterns move
  // only the selected nodes; group children keep their relative placement.
  const duplicateStep = (): Record<string, string> => {
    const { doc: d2, ids: map } = duplicateNodes(d, ids, [0, 0, 0])
    d = d2
    for (const sid of ids) {
      const nid = map[sid]
      if (nid) created.push(nid)
    }
    return map
  }

  if (spec.mode === 'circular') {
    const c = spec.center ?? ([0, 0, 0] as Vec3)
    const angle = spec.angle ?? 360
    if (!Number.isFinite(angle) || Math.abs(angle) < 1e-9 || Math.abs(angle) > 3600) {
      return { doc, ids: [] }
    }
    // Full circles: count steps (the wrap-around copy would collide with the
    // original); partial sweeps: count-1 steps so the last copy lands on the
    // end angle.
    const step = Math.abs(angle) >= 360 - 1e-9 ? angle / count : angle / (count - 1)
    for (let i = 1; i < count; i++) {
      const theta = (step * i * Math.PI) / 180
      const map = duplicateStep()
      const cos = Math.cos(theta)
      const sin = Math.sin(theta)
      for (const sid of ids) {
        const nid = map[sid]
        const node = nid ? d.nodes[nid] : undefined
        if (!node) continue
        const p = node.transform.position
        const dx = p[0] - c[0]
        const dy = p[1] - c[1]
        node.transform.position = patternRound([
          c[0] + dx * cos - dy * sin,
          c[1] + dx * sin + dy * cos,
          p[2],
        ])
        // Orientation follows the circle: pre-multiply by a world-Z rotation.
        const q = new THREE.Quaternion()
          .setFromAxisAngle(new THREE.Vector3(0, 0, 1), theta)
          .multiply(eulerToQuat(node.transform.rotation))
        node.transform.rotation = patternRound(quatToEuler(q))
      }
    }
    return { doc: d, ids: created }
  }

  // Linear
  const axis = spec.axis ?? 0
  const spacing = spec.spacing ?? 10
  if (!Number.isFinite(spacing) || Math.abs(spacing) < 1e-9) return { doc, ids: [] }
  for (let i = 1; i < count; i++) {
    const map = duplicateStep()
    const step = spacing * i
    for (const sid of ids) {
      const nid = map[sid]
      const node = nid ? d.nodes[nid] : undefined
      if (!node) continue
      const p = node.transform.position
      node.transform.position = patternRound([
        p[0] + (axis === 0 ? step : 0),
        p[1] + (axis === 1 ? step : 0),
        p[2] + (axis === 2 ? step : 0),
      ])
    }
  }
  return { doc: d, ids: created }
}
