// CanCAD v2 document model — THE CONTRACT. See ARCHITECTURE.md.
// Units: mm. Z up. Rotation in degrees (XYZ Euler).

export type Vec3 = [number, number, number]

export type ShapeKind =
  | 'box'
  | 'cylinder'
  | 'sphere'
  | 'cone'
  | 'torus'
  | 'wedge'
  | 'pyramid'
  | 'tube'
  | 'halfSphere'
  | 'paraboloid'
  | 'roof'
  | 'polygon' // n-sided prism
  | 'star'
  | 'heart'
  | 'roundRoof'
  | 'icosahedron'
  | 'gear'
  | 'arrow'
  | 'screw'
  | 'nut'
  | 'spring'
  | 'thread' // ISO metric threaded rod (external)
  | 'threadedHole' // host block with true internal ISO thread
  | 'text'
  | 'mesh' // imported mesh; params.assetId references Doc.assets
  | 'sketch' // 2D sketched profiles extruded by sketch.height (see SketchSpec)

export interface Transform {
  position: Vec3 // world-space (or parent-space for group children) location of the local origin
  rotation: Vec3 // degrees
}

// ---------- Edge fillets (B-rep, see src/brep/api.ts) ----------

/** Stable-ish reference to one edge of a node, in the node's LOCAL frame.
 *  For ShapeNodes, `mid` is normalized by size (mid[i] / size[i]) so the reference survives resizing;
 *  for GroupNodes it is raw local mm. `dir` is the unit edge direction (sign-insensitive). */
export interface EdgeRef {
  mid: Vec3
  dir: Vec3
}

export type FilletEdges =
  | { kind: 'all' }
  | { kind: 'top' }
  | { kind: 'bottom' }
  | { kind: 'vertical' }
  | { kind: 'refs'; refs: EdgeRef[] }

export interface FilletFeature {
  id: string
  edges: FilletEdges
  radius: number // mm
  style: 'round' | 'chamfer'
}

export interface NodeBase {
  id: string
  name: string
  parentId: string | null // null = top level
  transform: Transform
  color: string // CSS hex, e.g. '#e8562a'
  hole: boolean
  hidden: boolean
  locked: boolean
  /** Edge fillets/chamfers applied (in order) to this node's geometry by the B-rep kernel. */
  fillets?: FilletFeature[]
  /** Hollow this node's geometry into a shell of the given wall thickness (applied after fillets). */
  shell?: ShellSpec
}

/** Shell / hollow: keep a wall of `thickness` mm inside the outer surface. `open` removes the wall on
 *  that side (local frame) so the part becomes a cup/box instead of a closed hollow body. */
export interface ShellSpec {
  thickness: number
  open: 'none' | 'top' | 'bottom'
}

// ---------- Sketch (2D profiles extruded by a height; see src/geometry/sketch.ts) ----------

/** One workplane point: [x, y] in mm, kept exactly as drawn (never rescaled/recentred). */
export type SketchPt = [number, number]

/** An open polyline: the points the user clicked (>= 2). */
export interface PolylineSketchPrim {
  type: 'polyline'
  points: SketchPt[]
}

/** A circle primitive: centre + radius in mm (faceted to a 64-gon at build time). */
export interface CircleSketchPrim {
  type: 'circle'
  cx: number
  cy: number
  r: number
}

export type SketchPrim = PolylineSketchPrim | CircleSketchPrim

/** Parametric sketch payload of a `kind: 'sketch'` ShapeNode: `profiles` are closed
 *  rings in the workplane frame; a ring inside another is a hole (even-odd), like SVG
 *  import. Extruded by `height` mm along local +Z. Stored in the doc, never baked. */
export interface SketchSpec {
  profiles: SketchPrim[]
  height: number // mm
}

export type ParamValue = number | string | boolean

export interface ShapeNode extends NodeBase {
  type: 'shape'
  kind: ShapeKind
  size: Vec3 // [w(X), d(Y), h(Z)] mm, bounding box before rotation
  params: Record<string, ParamValue> // kind-specific, see ShapeDef.params
  /** Sketch profiles + extrusion height — present only for kind 'sketch'. */
  sketch?: SketchSpec
}

export interface GroupNode extends NodeBase {
  type: 'group'
  children: string[]
  /** Organic join: fuse the solid children with a rounded fillet of ~radius mm where they meet
   *  (smooth union, geometry/blend.ts) instead of a hard seam. */
  blend?: BlendSpec
}

export interface BlendSpec {
  radius: number // mm
}

export type DocNode = ShapeNode | GroupNode

export interface MeshAsset {
  name: string
  positions: number[] // flat xyz
  indices: number[] // triangles
}

export interface DocSettings {
  gridStep: number // mm snap for move/size
  rotateStep: number // degrees snap for rotate
  snapEnabled: boolean
  workplaneSize: [number, number] // mm
}

export interface Doc {
  version: 2
  name: string
  nodes: Record<string, DocNode>
  rootOrder: string[] // top-level node ids in outliner order
  assets: Record<string, MeshAsset>
  settings: DocSettings
}

// ---------- Shape definitions (geometry/shapes/*) ----------

export interface ParamSpec {
  key: string
  label: string
  type: 'number' | 'int' | 'string' | 'boolean' | 'select'
  default: ParamValue
  min?: number
  max?: number
  step?: number
  options?: string[] // for 'select'
}

// `Manifold` is the manifold-3d Manifold class instance; typed loosely here to keep this file dependency-free.
export interface ShapeDef {
  kind: ShapeKind
  label: string
  category: 'basic' | 'extra' | 'text' | 'imported'
  defaultSize: Vec3
  defaultColor: string
  params: ParamSpec[]
  // Build geometry in LOCAL space: bbox exactly [-w/2,w/2]×[-d/2,d/2]×[0,h].
  // `wasm` is the initialized manifold-3d module.
  build(wasm: any, size: Vec3, params: Record<string, ParamValue>, ctx: BuildContext): any /* Manifold */
}

export interface BuildContext {
  assets: Record<string, MeshAsset>
}

export const DEFAULT_SETTINGS: DocSettings = {
  gridStep: 1,
  rotateStep: 15,
  snapEnabled: true,
  workplaneSize: [200, 200],
}

export function emptyDoc(name = 'Untitled design'): Doc {
  return { version: 2, name, nodes: {}, rootOrder: [], assets: {}, settings: { ...DEFAULT_SETTINGS } }
}
