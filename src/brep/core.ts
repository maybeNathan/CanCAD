// BoolForge B-rep core — environment-agnostic logic used by BOTH the worker
// and node tests. Receives the initialized replicad/OpenCascade module and
// provides build/mesh/edges/STEP export.
//
// MEMORY RULES:
//   - Every replicad Shape/Transform/EdgeFinder etc. has one owner that must
//     call .delete() on it. This module tracks ownership explicitly.
//   - `buildShape` CONSUMES the recipe node (does not need to be freed by caller).
//   - `buildMesh` copies buffers before deleting the shape.
//   - `listEdges` does NOT delete the shape (caller must delete).

import * as R from 'replicad'
import type { EdgeRef, Vec3 } from '../model/types'
import type {
  Recipe,
  NodeTransform,
  EdgeSelector,
  FilletOp,
  BrepMesh,
  EdgeInfo,
} from './protocol'
import { edgeRefFor, matchRefs } from './edgeRefs'

let replicadReady = false

/**
 * Initialize the replicad module with the given OpenCascade instance.
 * Call this once before any build/edges calls.
 */
export function initCore(oc: any): void {
  R.setOC(oc)
  // manifold-3d must also be available for tessellation.
  replicadReady = true
}

export function isReady(): boolean {
  return replicadReady
}

// ---------- Helpers ----------

function bboxOf(shape: any): { min: Vec3; max: Vec3 } {
  const [min, max] = shape.boundingBox.bounds
  return {
    min: [min[0], min[1], min[2]],
    max: [max[0], max[1], max[2]],
  }
}

function edgePoints(e: any): { a: Vec3; b: Vec3; mid: Vec3 } {
  const sp = e.startPoint
  const ep = e.endPoint
  return {
    a: [sp.x, sp.y, sp.z],
    b: [ep.x, ep.y, ep.z],
    mid: [(sp.x + ep.x) / 2, (sp.y + ep.y) / 2, (sp.z + ep.z) / 2],
  }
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
    case 'refs':
      return false // handled in applyFillet via matchRefs (needs all edges)
    default:
      return false
  }
}

function applyTransform(shape: any, t?: NodeTransform): any {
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

function applyMirrorShape(shape: any, mirror?: Vec3): any {
  if (!mirror) return shape
  const bb = bboxOf(shape)
  const cx = (bb.min[0] + bb.max[0]) / 2
  const cy = (bb.min[1] + bb.max[1]) / 2
  const cz = (bb.min[2] + bb.max[2]) / 2
  let s = shape
  if (mirror[0]) s = s.translate([cx, 0, 0]).mirror([1, 0, 0]).translate([-cx, 0, 0])
  if (mirror[1]) s = s.translate([0, cy, 0]).mirror([0, 1, 0]).translate([0, -cy, 0])
  if (mirror[2]) s = s.translate([0, 0, cz]).mirror([0, 0, 1]).translate([0, 0, -cz])
  return s
}

function applyFillet(shape: any, op: FilletOp): any {
  const bb = bboxOf(shape)
  // Guard: radii ≥ half the smallest extent can make OpenCascade hang; clamp just below it.
  const minExt = Math.min(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2])
  if (op.radius >= minExt * 0.49) op = { ...op, radius: minExt * 0.49 }
  // 'refs': choose the single nearest parallel edge per ref over ALL edges (matchRefs),
  // then let the filter accept exactly those edges.
  let chosen: Vec3[] | null = null
  if (op.edges.kind === 'refs') {
    const all = (shape.edges as any[]).map((e) => edgePoints(e))
    const idx = matchRefs(all, op.edges.refs, op.edges.normalizeBy)
    chosen = idx.filter((i) => i >= 0).map((i) => all[i].mid)
  }
  const tol = 1e-6 * Math.max(1, ...bb.max.map((v, i) => v - bb.min[i]))
  const isChosen = (e: any): boolean => {
    const m = edgePoints(e).mid
    return chosen!.some((c) => Math.abs(c[0] - m[0]) < tol && Math.abs(c[1] - m[1]) < tol && Math.abs(c[2] - m[2]) < tol)
  }
  const filter = (f: any) =>
    f.and([
      (fe: any) =>
        fe.when((el: any) =>
          chosen ? isChosen(el.element) : edgeMatch(el.element, op.edges, bb.min[2], bb.max[2]),
        ),
    ])
  let result: any
  try {
    result = op.style === 'chamfer' ? shape.chamfer(op.radius, filter) : shape.fillet(op.radius, filter)
  } catch (err: any) {
    shape.delete()
    // OpenCascade throws message-less wasm exceptions; turn them into something a user can act on.
    const what = op.style === 'chamfer' ? 'Chamfer' : 'Fillet'
    const detail = typeof err?.message === 'string' && err.message ? ` (${err.message})` : ''
    throw new Error(`${what} of ${op.radius} mm failed — try a smaller radius or fewer edges${detail}`)
  }
  shape.delete()
  return result
}

function applyFillets(shape: any, fillets?: FilletOp[]): any {
  let result = shape
  for (const op of fillets ?? []) {
    result = applyFillet(result, op)
  }
  return result
}

// ---------- Primitives ----------

function buildConeRaw(sides?: number): any {
  if (sides && sides > 0) {
    // Polygonal cone: build as extruded polygon with taper
    const sk = new R.Sketcher('XY')
    const r = 10
    for (let i = 0; i < sides; i++) {
      const a = (2 * Math.PI * i) / sides
      const x = r * Math.cos(a)
      const y = r * Math.sin(a)
      if (i === 0) sk.movePointerTo([x, y])
      else sk.lineTo([x, y])
    }
    sk.close()
    const sketch = sk.done()
    const s = sketch.extrude(15) // taper via fitToSize
    sketch.delete()
    return s
  }
  // True cone via revolve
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

function fitToSize(m: any, size: Vec3): any {
  const bb = bboxOf(m)
  const ext: Vec3 = [
    bb.max[0] - bb.min[0],
    bb.max[1] - bb.min[1],
    bb.max[2] - bb.min[2],
  ]
  const [w, d, h] = size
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

function buildPrimitive(node: Recipe): any {
  const [w, d, h] = node.size
  let s: any
  switch (node.kind) {
    case 'box':
      s = R.makeBaseBox(w, d, h)
      break
    case 'cylinder': {
      const sides = node.sides
      if (sides && sides > 0) {
        // Polygon prism via extrude
        const r = w / 2
        const sk = new R.Sketcher('XY')
        for (let i = 0; i < sides; i++) {
          const a = (2 * Math.PI * i) / sides
          const x = r * Math.cos(a)
          const y = r * Math.sin(a)
          if (i === 0) sk.movePointerTo([x, y])
          else sk.lineTo([x, y])
        }
        sk.close()
        const sketch = sk.done()
        s = sketch.extrude(h)
      } else {
        s = R.makeCylinder(w / 2, h)
      }
      break
    }
    case 'sphere':
      s = R.makeSphere(w / 2).translateZ(w / 2)
      break
    case 'cone': {
      const raw = buildConeRaw(node.sides)
      const ratio = node.topRadiusRatio ?? 0
      if (ratio > 0 && (!node.sides || node.sides === 0)) {
        // With topRadiusRatio: need to cut the cone top
        const cone = fitToSize(raw, [w, d, h])
        // Apply ratio by scaling the top
        // Simple approach: if ratio > 0, scale the top face
        // For simplicity, use a two-step approach: build full cone, then cut top
        const fullH = h
        const cutH = fullH * (1 - ratio)
        if (ratio >= 1) {
          // Full cylinder
          cone.delete()
          s = R.makeCylinder(w / 2, h)
        } else if (ratio > 0) {
          // Cut the top to create a truncated cone
          const cutter = R.makeBaseBox(w * 1.1, d * 1.1, fullH * ratio * 0.5)
          const cutterBB = bboxOf(cutter)
          const cutterMoved = cutter.translate(0, 0, fullH - cutterBB.max[2] / 2)
          const truncated = cone.cut(cutterMoved)
          cone.delete()
          cutter.delete()
          cutterMoved.delete()
          s = truncated
        } else {
          s = cone
        }
      } else {
        s = fitToSize(raw, [w, d, h])
      }
      break
    }
    case 'torus':
      throw new Error('torus not supported in B-rep (replicad revolve bug)')
    case 'extrude': {
      const rings = node.profile ?? [[]]
      const height = node.height ?? h
      const plane = node.plane ?? 'XY'
      // One sketch per ring (a single Sketcher can't hold several closed loops).
      // EvenOdd: a ring nested inside an odd number of other rings is a hole.
      const valid = rings.filter((r) => r.length >= 3)
      const inside = (pt: number[], ring: number[][]): boolean => {
        let c = false
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const [xi, yi] = ring[i], [xj, yj] = ring[j]
          if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c
        }
        return c
      }
      const solids: any[] = []
      const holes: any[] = []
      valid.forEach((ring, idx) => {
        const depth = valid.reduce((n, other, j) => (j !== idx && inside(ring[0], other) ? n + 1 : n), 0)
        const sk = new R.Sketcher(plane)
        ring.forEach((p, i) => (i === 0 ? sk.movePointerTo([p[0], p[1]]) : sk.lineTo([p[0], p[1]])))
        const solid = sk.close().extrude(height)
        ;(depth % 2 === 0 ? solids : holes).push(solid)
      })
      if (solids.length === 0) throw new Error('extrude profile has no outer ring')
      s = solids.length === 1 ? solids[0] : solids[0].fuse(solids.slice(1))
      if (holes.length) s = s.cut(holes.length === 1 ? holes[0] : holes[0].fuse(holes.slice(1)))
      break
    }
    default:
      throw new Error(`Unknown primitive kind: ${node.kind}`)
  }
  return applyTransform(s, node.transform)
}

// ---------- Recipe building ----------

function _buildRecipe(node: Recipe): any {
  if (node.kind === 'group') {
    const children = (node.children ?? []).map(_buildRecipe)
    const holes = (node.holes ?? []).map(_buildRecipe)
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

// ---------- Public API ----------

/**
 * Build a Shape3D from a recipe. Caller must call .delete() on the returned shape.
 */
export function buildShape(recipe: Recipe): any {
  return _buildRecipe(recipe)
}

/**
 * Build a tessellated mesh from a recipe. Buffers are copied before the shape
 * is deleted, so the caller gets owned buffers.
 */
export function buildMesh(recipe: Recipe): { positions: Float32Array; indices: Uint32Array } {
  const shape = buildShape(recipe)
  const meshShape = shape.meshShape({ tolerance: 0.05, angularTolerance: 0.2 })
  const md = meshShape.mesh()
  const vertices = Float32Array.from(md.vertices ?? [])
  const triangles = Array.from(md.triangles ?? []) as number[]
  try { meshShape.delete() } catch { /* already freed */ }
  shape.delete()

  const vertMap = new Map<string, number>()
  const positions: number[] = []
  const indices: number[] = []
  for (let t = 0; t < triangles.length; t += 3) {
    for (const vi of [triangles[t], triangles[t + 1], triangles[t + 2]]) {
      const x = vertices[vi * 3]
      const y = vertices[vi * 3 + 1]
      const z = vertices[vi * 3 + 2]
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
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) }
}

/**
 * List edges of the recipe root shape (WITHOUT the root's own fillets applied).
 * Returns EdgeInfo[] with index, a, b, mid — all in the shape's local frame.
 * The shape is deleted; caller does not need to free it.
 */
export function listEdges(recipe: Recipe): EdgeInfo[] {
  // Build without fillets to get the raw edges.
  // Make a shallow copy to avoid mutating the recipe.
  const { fillets, ...rest } = recipe
  const shape = buildShape({ ...recipe, fillets: undefined })

  const edges = shape.edges
  const result = edges.map((e: any, index: number) => ({
    index,
    ...edgePoints(e),
  }))
  shape.delete()
  return result
}

/**
 * Export recipes as a STEP file. Returns a Uint8Array.
 */
export async function exportStep(recipes: Recipe[]): Promise<Uint8Array> {
  const shapes = recipes.map(r => buildShape(r))

  let blob: Blob
  if (shapes.length === 0) {
    blob = new Blob(['ISO-10303-21'], { type: 'application/STEP' })
  } else if (shapes.length === 1) {
    // Single shape: use blobSTEP()
    blob = shapes[0].blobSTEP()
  } else {
    // Multiple shapes: fuse them into one, then use blobSTEP()
    // This avoids the synchronous exportSTEP which deletes shapes internally
    let compound = shapes[0]
    for (let i = 1; i < shapes.length; i++) {
      compound = compound.fuse(shapes[i])
    }
    blob = compound.blobSTEP()
    compound.delete()
  }

  // Clean up individual shapes
  shapes.forEach(s => s.delete())

  // Convert Blob to Uint8Array
  const buf = await blob.arrayBuffer()
  return new Uint8Array(buf)
}
