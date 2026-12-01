// BoolForge B-rep spike — message protocol between the main thread and
// src/brep/worker.ts (replicad/OpenCascade). Units are mm, Z is up, and all
// primitives share the BoolForge convention: base at z=0, centered in X/Y.

export type Vec3 = [number, number, number]

// ---------- Recipes ----------
// A recipe describes a subtree of nodes to build in the B-rep kernel.
// Only the node kinds needed for the fillet spike are supported.

export interface NodeTransform {
  position: Vec3
  rotation: Vec3 // degrees, XYZ Euler
}

export type PrimitiveKind = 'box' | 'cylinder' | 'sphere' | 'cone' | 'torus' | 'extrudedPolygon'

export interface RecipeNode {
  kind: PrimitiveKind | 'group'
  // [w(X), d(Y), h(Z)] in mm; for circle-based primitives [diameter, diameter, height].
  size: Vec3
  transform?: NodeTransform
  // group only: children to fuse (solids) and cut (holes), in BoolForge group order.
  children?: RecipeNode[]
  holes?: RecipeNode[]
  // extrudedPolygon only: n sides (default 6).
  sides?: number
  // Edge fillets/chamfers applied AFTER the node is built (post-boolean for groups).
  fillets?: FilletOp[]
}

// Spike edge selectors — evaluated against the shape's own bounding box and
// edge endpoints (see worker.ts).
export type EdgeSelector =
  | { kind: 'all' }
  | { kind: 'top' } // both endpoints at z ≈ maxZ
  | { kind: 'bottom' } // both endpoints at z ≈ minZ
  | { kind: 'vertical' } // both endpoints share x,y (edge parallel to Z)
  | { kind: 'indices'; indices: number[] } // replicad edge indices from an 'edges' op

export interface FilletOp {
  edges: EdgeSelector
  radius: number // mm
  style: 'round' | 'chamfer'
}

export type Recipe = RecipeNode

// ---------- Messages ----------

export interface BuildRequest {
  op: 'build'
  id: string
  recipe: Recipe
}

export interface EdgesRequest {
  op: 'edges'
  id: string
  recipe: Recipe
}

export type WorkerRequest = BuildRequest | EdgesRequest

// Tessellated mesh returned for 'build'. Buffers are transferred (detached).
export interface BrepMesh {
  positions: Float32Array
  indices: Uint32Array
}

export interface EdgeInfo {
  index: number
  a: Vec3
  b: Vec3
  mid: Vec3
}

export interface OkReply {
  id: string
  ok: true
  mesh?: BrepMesh
  edges?: EdgeInfo[]
  ms: number
}

export interface ErrorReply {
  id: string
  ok: false
  error: string
  ms: number
}

export interface InitReply {
  id: 'init'
  ok: boolean
  error?: string
  ms: number
}

export type WorkerReply = OkReply | ErrorReply | InitReply

// What the page reports for measurements and numerical verification.
export interface SpikeResult {
  name: string
  ms: number
  vertices: number
  triangles: number
  volume?: number
  meshClosed?: boolean
}

export interface SpikeReport {
  initMs: number
  status: string
  results: SpikeResult[]
  checks: Record<string, boolean | string>
}
