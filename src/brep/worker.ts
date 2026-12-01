// BoolForge B-rep spike worker — replicad on top of replicad-opencascadejs.
// Loaded lazily by src/brep/client.ts as a Vite module worker. Everything here
// is spike-only; the rest of BoolForge never imports this file.
//
// The worker initializes OpenCascade wasm once ('ready' is posted), then
// answers 'build' and 'edges' requests using JSON recipes (protocol.ts).

/// <reference lib="webworker" />

// The package exports a default `init()` (see replicad_single.d.ts).
// eslint-disable-next-line
import initOC from 'replicad-opencascadejs'
// Import the wasm URL so Vite emits replicad_single.wasm into dist/assets and
// rewrites this to the hashed asset URL at build time.
import wasmUrl from 'replicad-opencascadejs/wasm?url'
import * as R from 'replicad'
import manifoldModule from 'manifold-3d'

import type {
  BrepMesh,
  EdgeInfo,
  EdgeSelector,
  FilletOp,
  NodeTransform,
  Recipe,
  RecipeNode,
  Vec3,
  WorkerReply,
} from './protocol'

const self = globalThis as unknown as DedicatedWorkerGlobalScope

// MeshShape mesh → plain { positions, indices } with unique vertices.
// `md.vertices` is a flat array [x0,y0,z0,x1,y1,z1,...] and `md.triangles` is
// a flat array of vertex indices [i0,j0,k0,i1,j1,k1,...]. The manifold mesh may
// repeat the same vertex at different indices (per face group), so we
// deduplicate by (x,y,z).
function meshDataToBrepMesh(md: any): BrepMesh {
  const verts: number[] = md.vertices ?? []
  const tris: number[] = md.triangles ?? []
  const vertMap = new Map<string, number>()
  const positions: number[] = []
  const indices: number[] = []
  for (let t = 0; t < tris.length; t += 3) {
    for (const vi of [tris[t], tris[t + 1], tris[t + 2]]) {
      const x = verts[vi * 3]
      const y = verts[vi * 3 + 1]
      const z = verts[vi * 3 + 2]
      const key = `${x},${y},${z}`
      let out = vertMap.get(key)
      if (out === undefined) {
        out = positions.length / 3
        positions.push(x, y, z)
        vertMap.set(key, out)
      }
      indices.push(out)
    }
  }
  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
  }
}

// Tessellate a replicad shape into a BrepMesh. `shape` is always deleted; the
// temporary MeshShape is freed afterwards. The mesh() result borrows memory
// owned by `shape`, so copy it into owned arrays BEFORE deleting anything.
function tessellate(shape: any): BrepMesh {
  const meshShape = shape.meshShape({ tolerance: 0.05, angularTolerance: 0.2 })
  const md = meshShape.mesh()
  // Copy into owned JS arrays immediately.
  const vertices = Float32Array.from(md.vertices ?? [])
  const triangles = Array.from(md.triangles ?? [])
  // Now safe to free both the original shape and the mesh wrapper.
  try { meshShape.delete() } catch { /* already freed */ }
  shape.delete()
  return meshDataToBrepMesh({ vertices, triangles })
}

function bboxOf(shape: any): { min: Vec3; max: Vec3 } {
  // shape.boundingBox.bounds is [[x,y,z], [x,y,z]] (min, max).
  const [min, max] = shape.boundingBox.bounds
  return {
    min: [min[0], min[1], min[2]],
    max: [max[0], max[1], max[2]],
  }
}

function edgePoints(e: any): { a: Vec3; b: Vec3; mid: Vec3 } {
  // startPoint/endPoint are replicad Vector objects ({x,y,z}).
  const sp = e.startPoint
  const ep = e.endPoint
  return {
    a: [sp.x, sp.y, sp.z],
    b: [ep.x, ep.y, ep.z],
    mid: [(sp.x + ep.x) / 2, (sp.y + ep.y) / 2, (sp.z + ep.z) / 2],
  }
}

// List edges with stable indices (the shape's `edges` getter order).
function listEdges(shape: any): { index: number; a: Vec3; b: Vec3; mid: Vec3 }[] {
  const edges = shape.edges
  return edges.map((e: any, index: number) => ({ index, ...edgePoints(e) }))
}

function edgeMatch(e: any, sel: EdgeSelector, minZ: number, maxZ: number): boolean {
  const eps = Math.max(1e-4, (maxZ - minZ) * 1e-5)
  const { a, b } = edgePoints(e)
  switch (sel.kind) {
    case 'all':
      return true
    case 'top':
      return Math.abs(a[2] - maxZ) < eps && Math.abs(b[2] - maxZ) < eps
    case 'bottom':
      return Math.abs(a[2] - minZ) < eps && Math.abs(b[2] - minZ) < eps
    case 'vertical':
      return Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps
    case 'indices':
      return sel.indices.includes(e.hashCode)
  }
}

// Apply one fillet/chamfer op to a shape (returns a NEW shape; `shape` is
// always deleted). The predicate receives { normal, element } where element is
// the actual Edge, so we match on `el.element`.
function applyFillet(shape: any, op: FilletOp): any {
  const bb = bboxOf(shape)
  const filter = (f: any) =>
    f.and([
      (fe: any) =>
        fe.when((el: any) =>
          edgeMatch(el.element, op.edges, bb.min[2], bb.max[2]),
        ),
    ])
  const result =
    op.style === 'chamfer' ? shape.chamfer(op.radius, filter) : shape.fillet(op.radius, filter)
  shape.delete()
  return result
}

// Scale + translate a shape so its bbox becomes exactly [−w/2,w/2]×[−d/2,d/2]×[0,h].
// replicad `scale` is uniform (scalar) only, so build primitives at the right
// proportions first; this normalizes size and centers XY / lifts to z=0.
// Consumes `m` (deletes it) and returns the new shape.
function fitToSize(m: any, size: Vec3): any {
  const bb = bboxOf(m)
  const ext: Vec3 = [
    bb.max[0] - bb.min[0],
    bb.max[1] - bb.min[1],
    bb.max[2] - bb.min[2],
  ]
  const [w, d, h] = size
  // Uniform scale factor (use Z extent; primitives are built with matching X/Y/Z ratios).
  const s = ext[2] > 1e-9 ? h / ext[2] : 1
  const scaled = m.scale(s)
  m.delete()
  const bb2 = bboxOf(scaled)
  const cx = (bb2.min[0] + bb2.max[0]) / 2
  const cy = (bb2.min[1] + bb2.max[1]) / 2
  const cz = bb2.min[2]
  const result = scaled.translate(-cx, -cy, -cz)
  scaled.delete()
  return result
}

// Build a cone via XY-plane revolve around X (the only revolve axis that works
// reliably in replicad 1.2.1). The raw shape has axis along X; fitToSize
// normalizes it to the target size (uniform scale preserves the cone shape).
function buildConeRaw(): any {
  const sk = new R.Sketcher('XY')
  sk.movePointerTo([10, 0])
  sk.lineTo([0, 15])
  sk.lineTo([0, 0])
  sk.close()
  const sketch = sk.done()
  const s = sketch.revolve('X')
  sketch.delete()
  return s
}

// ---------- Primitives (BoolForge conventions: base z=0, centered XY) ----------

function buildPrimitive(node: RecipeNode): any {
  const [w, d, h] = node.size
  let s: any
  switch (node.kind) {
    case 'box':
      // makeBaseBox is already centered X/Y with corner at z=0.
      s = R.makeBaseBox(w, d, h)
      break
    case 'cylinder':
      s = R.makeCylinder(w / 2, h)
      break
    case 'sphere':
      // makeSphere is centered at origin; lift so the base sits at z=0.
      s = R.makeSphere(w / 2).translateZ(w / 2)
      break
    case 'cone':
      // No makeCone: revolve a right triangle around X, then normalize.
      s = fitToSize(buildConeRaw(), [w, d, h])
      break
    case 'torus':
      // Torus is not reliably constructible in replicad 1.2.1 (revolve of an
      // ellipse produces a flat/degenerate shape). Not needed for the spike.
      throw new Error('torus not supported in spike (replicad revolve bug)')
    case 'extrudedPolygon': {
      const n = node.sides ?? 6
      const r = w / 2
      const sk = new R.Sketcher('XY')
      for (let i = 0; i < n; i++) {
        const a = (2 * Math.PI * i) / n
        const x = r * Math.cos(a)
        const y = r * Math.sin(a)
        if (i === 0) sk.movePointerTo([x, y])
        else sk.lineTo([x, y])
      }
      sk.close()
      const sketch = sk.done()
      s = sketch.extrude(h)
      break
    }
    default:
      throw new Error(`Unknown primitive kind: ${node.kind}`)
  }
  return applyTransform(s, node.transform)
}

// XYZ Euler rotation (degrees) about the local origin, then translation.
// replicad `rotate` takes radians and applies R(p - origin); composing X, Y,
// Z in that call order yields the XYZ intrinsic matrix R = Rz·Ry·Rx, which is
// what THREE.Euler('XYZ') produces.
function applyTransform(shape: any, t?: NodeTransform): any {
  // replicad transforms return NEW shapes and consume the original; reassign.
  if (!t) return shape
  const [px, py, pz] = t.position ?? [0, 0, 0]
  const [rx, ry, rz] = t.rotation ?? [0, 0, 0]
  const deg = Math.PI / 180
  let s = shape
  if (rx !== 0) s = s.rotate(rx * deg, [0, 0, 0], [1, 0, 0])
  if (ry !== 0) s = s.rotate(ry * deg, [0, 0, 0], [0, 1, 0])
  if (rz !== 0) s = s.rotate(rz * deg, [0, 0, 0], [0, 0, 1])
  if (px !== 0 || py !== 0 || pz !== 0) s = s.translate(px, py, pz)
  return s
}

function applyFillets(shape: any, fillets?: FilletOp[]): any {
  let result = shape
  for (const op of fillets ?? []) {
    result = applyFillet(result, op)
  }
  return result
}

// ---------- Recipe building ----------

function buildShape(node: Recipe): any {
  if (node.kind === 'group') {
    const children = (node.children ?? []).map(buildShape)
    const holes = (node.holes ?? []).map(buildShape)
    let result: any
    if (children.length === 0) {
      throw new Error('group recipe needs at least one solid child')
    } else if (children.length === 1) {
      result = children[0]
    } else {
      result = children[0].fuse(children.slice(1))
      for (const c of children) if (c !== result) c.delete()
    }
    if (holes.length > 0) {
      const holeUnion = holes.length === 1 ? holes[0] : holes[0].fuse(holes.slice(1))
      if (holes.length > 1) for (const c of holes) if (c !== holeUnion) c.delete()
      result = result.cut(holeUnion)
      holeUnion.delete()
    }
    return applyFillets(result, node.fillets)
  }
  let s = buildPrimitive(node)
  return applyFillets(s, node.fillets)
}

// ---------- Message handling ----------

function replyBuild(id: string, recipe: Recipe): WorkerReply {
  const t0 = performance.now()
  try {
    const shape = buildShape(recipe)
    const mesh = tessellate(shape)
    const ms = performance.now() - t0
    return {
      id,
      ok: true,
      mesh,
      ms,
    }
  } catch (err: any) {
    return { id, ok: false, error: String(err?.message ?? err), ms: 0 }
  }
}

function replyEdges(id: string, recipe: Recipe): WorkerReply {
  const t0 = performance.now()
  try {
    const shape = buildShape(recipe)
    const edges = listEdges(shape)
    shape.delete()
    const ms = performance.now() - t0
    return { id, ok: true, edges, ms }
  } catch (err: any) {
    return { id, ok: false, error: String(err?.message ?? err), ms: 0 }
  }
}

self.onmessage = (ev: MessageEvent) => {
  const msg = ev.data
  if (msg.op === 'build') {
    const reply = replyBuild(msg.id, msg.recipe)
    // Transfer mesh buffers if present.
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
  self.postMessage({ id: '?', ok: false, error: `Unknown op: ${msg?.op}` } as WorkerReply)
}

// ---------- Init ----------

async function initialize() {
  // Point the loader at the Vite-emitted wasm asset (hashed URL in build).
  const oc: any = await initOC({ locateFile: () => wasmUrl })
  R.setOC(oc)
  // meshShape() tessellates via manifold-3d; load it and hand it to replicad.
  const manifoldWasm: any = await manifoldModule()
  manifoldWasm.setup()
  R.setManifold(manifoldWasm)
  self.postMessage({ id: 'init', ok: true, ms: 0 })
}

initialize().catch((err) => {
  self.postMessage({ id: 'init', ok: false, error: String(err?.message ?? err) })
})
