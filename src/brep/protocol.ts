// CanCAD B-rep spike — message protocol between the main thread and
// src/brep/worker.ts (replicad/OpenCascade). Units are mm, Z is up, and all
// primitives share the CanCAD convention: base at z=0, centered in X/Y.

import type { EdgeRef } from '../model/types'

export type Vec3 = [number, number, number]

// ---------- Recipes ----------
// A recipe describes a subtree of nodes to build in the B-rep kernel.

export interface NodeTransform {
  position: Vec3
  rotation: Vec3 // degrees, XYZ Euler
  /** Mirror about the bbox center on these axes (world/local frame). */
  mirror?: Vec3 // [mirrorX, mirrorY, mirrorZ] — true mirrors about the center
}

/** Kinds that map directly to a replicad primitive or operation. */
export type PrimitiveKind =
  | 'box'
  | 'cylinder'
  | 'sphere'
  | 'cone'
  | 'torus'
  | 'extrude'
  | 'group'
  | 'pyramid'
  | 'paraboloid'
  | 'icosahedron'
  | 'nut'

export interface RecipeNode {
  kind: PrimitiveKind
  // [w(X), d(Y), h(Z)] in mm; for circle-based primitives [diameter, diameter, height].
  size: Vec3
  transform?: NodeTransform
  // group only: children to fuse (solids) and cut (holes), in CanCAD group order.
  children?: RecipeNode[]
  holes?: RecipeNode[]
  // cylinder/cone: polygon sides (0 = true circle; >0 = polygon prism via extrude).
  sides?: number
  // cone only: top radius ratio (0 = apex, 1 = cylinder).
  topRadiusRatio?: number
  // extrude only: 2D profile rings (first = outer, rest = holes).
  // Each ring is an array of [x, y] points in the profile plane.
  // plane: 'XY' = profile in XY, extruded along +Z; 'XZ' = profile in XZ, extruded along +Y.
  profile?: number[][][]
  height?: number
  plane?: 'XY' | 'XZ'
  // pyramid/nut: number of base sides
  // paraboloid: revolution segments (default 32)
  segments?: number
  // nut: hole diameter ratio (default 0.4)
  holeRatio?: number
  // Edge fillets/chamfers applied AFTER the node is built (post-boolean for groups).
  fillets?: FilletOp[]
}

export type Recipe = RecipeNode

// ---------- Edge selectors ----------

/** How to select edges for a fillet/chamfer operation. */
export type EdgeSelector =
  | { kind: 'all' }
  | { kind: 'top' } // both endpoints at z ≈ maxZ
  | { kind: 'bottom' } // both endpoints at z ≈ minZ
  | { kind: 'vertical' } // both endpoints share x,y (edge parallel to Z)
  | { kind: 'refs'; refs: EdgeRef[]; normalizeBy?: Vec3 }

export interface FilletOp {
  edges: EdgeSelector
  radius: number // mm
  style: 'round' | 'chamfer'
}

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

export interface StepRequest {
  op: 'step'
  id: string
  recipes: Recipe[]
}

export interface StepImportRequest {
  op: 'step-import'
  id: string
  /** STEP file bytes (ISO-10303-21). */
  data: Uint8Array
}

export type WorkerRequest = BuildRequest | EdgesRequest | StepRequest | StepImportRequest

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
  step?: Uint8Array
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
