// CanCAD B-rep recipe builder — converts Doc nodes to B-rep recipes.
// Used by both the worker adapter and node tests.

import type { Doc, DocNode, ShapeNode, GroupNode, Vec3 } from '../model/types'
import type { Recipe, NodeTransform, FilletOp, EdgeSelector } from './protocol'
import { edgeRefFor } from './edgeRefs'

// Shape kinds supported by the B-rep kernel.
const SUPPORTED_KINDS = new Set<string>([
  'box', 'cylinder', 'sphere', 'cone', 'torus',
  'halfSphere', 'polygon', 'star', 'heart', 'arrow', 'gear', 'tube', 'text',
  'wedge', 'roof', 'roundRoof',
  'pyramid', 'icosahedron', 'nut',
])

// Shape kinds that are NOT supported (with reason).
const UNSUPPORTED: Record<string, string> = {
  mesh: 'imported mesh, not a parametric solid',
  screw: 'complex threaded geometry not yet supported',
  spring: 'helical sweep not yet supported',
  thread: 'complex threaded geometry not yet supported',
  threadedHole: 'complex threaded geometry not yet supported',
  paraboloid: 'curved revolve profile not yet supported for fillets',
}

/** Check if a node's subtree can be represented as B-rep. */
export function brepSupport(doc: Doc, id: string): { ok: true } | { ok: false; reason: string } {
  const node = doc.nodes[id]
  if (!node) return { ok: false, reason: `node ${id} not found` }
  return _checkSupport(doc, node, true)
}

function _checkSupport(doc: Doc, node: DocNode, isRoot = false): { ok: true } | { ok: false; reason: string } {
  // The root's own shell is applied after the B-rep mesh (evaluate.ts); a shelled CHILD is not
  // representable in the recipe.
  if (!isRoot && node.shell && node.shell.thickness > 0) {
    return { ok: false, reason: `"${node.name}" is shelled — shelled parts inside a group can't be filleted yet` }
  }
  if (node.type === 'group' && node.blend && node.blend.radius > 0) {
    return { ok: false, reason: `"${node.name}" uses an organic join — it can't be combined with fillets yet` }
  }
  if (node.type === 'shape') {
    const reason = _shapeSupport(node)
    if (reason) return { ok: false, reason }
    return { ok: true }
  }
  for (const cid of node.children) {
    const child = doc.nodes[cid]
    if (!child || child.hidden) continue
    const r = _checkSupport(doc, child)
    if (!r.ok) return r
  }
  return { ok: true }
}

function _shapeSupport(node: ShapeNode): string | null {
  // Check kind
  if (!SUPPORTED_KINDS.has(node.kind)) {
    return UNSUPPORTED[node.kind] ?? `${node.kind} not supported`
  }

  // Threaded nut: complex geometry not yet supported
  if (node.kind === 'nut' && node.params.threaded) {
    return 'threaded nut not yet supported'
  }

  return null
}

/**
 * Build a B-rep Recipe from a Doc node subtree.
 * @param includeOwnFillets — if true, include this node's fillets in the recipe
 * @param frame — 'local' for node-local frame, 'world' for world frame
 */
export function buildRecipe(
  doc: Doc,
  id: string,
  opts: { includeOwnFillets: boolean; frame: 'local' | 'world' } = {
    includeOwnFillets: true,
    frame: 'local',
  },
): Recipe {
  const node = doc.nodes[id]
  if (!node) throw new Error(`node ${id} not found`)
  return _buildNode(doc, node, opts)
}

function _buildNode(
  doc: Doc,
  node: DocNode,
  opts: { includeOwnFillets: boolean; frame: 'local' | 'world' },
): Recipe {
  if (node.type === 'group') {
    return _buildGroup(doc, node, opts)
  }
  return _buildShapeNode(doc, node, opts)
}

function _buildGroup(
  doc: Doc,
  node: GroupNode,
  opts: { includeOwnFillets: boolean; frame: 'local' | 'world' },
): Recipe {
  const transform = _buildTransform(node.transform, node)
  const recipe: Recipe = {
    kind: 'group',
    size: [0, 0, 0],
    transform,
    children: [],
    holes: [],
  }

  for (const childId of node.children) {
    const child = doc.nodes[childId]
    if (!child) continue
    if (child.hidden) continue // hidden children are skipped in group recipes
    const childRecipe = _buildNode(doc, child, opts)
    if (child.hole) {
      recipe.holes!.push(childRecipe)
    } else {
      recipe.children!.push(childRecipe)
    }
  }

  // Include this group's own fillets
  if (opts.includeOwnFillets && node.fillets && node.fillets.length > 0) {
    recipe.fillets = _filletFeaturesToOps(node.fillets)
  }

  return recipe
}

function _buildShapeNode(
  doc: Doc,
  node: ShapeNode,
  opts: { includeOwnFillets: boolean; frame: 'local' | 'world' },
): Recipe {
  const transform = _buildTransform(node.transform, node)

  const recipe = _kindToRecipe(node, transform)

  // Convert shape's built-in edge params to FilletOps (prepend so they apply first)
  const shapeFillets: FilletOp[] = []
  const p = node.params
  if (p.cornerRadius && Number(p.cornerRadius) > 0) {
    shapeFillets.push({
      edges: { kind: 'vertical' },
      radius: Number(p.cornerRadius),
      style: 'round',
    })
  }
  if (p.filletTop && Number(p.filletTop) > 0) {
    shapeFillets.push({
      edges: { kind: 'top' },
      radius: Number(p.filletTop),
      style: (p.edgeStyle === 'chamfer' ? 'chamfer' : 'round') as 'round' | 'chamfer',
    })
  }
  if (p.filletBottom && Number(p.filletBottom) > 0) {
    shapeFillets.push({
      edges: { kind: 'bottom' },
      radius: Number(p.filletBottom),
      style: (p.edgeStyle === 'chamfer' ? 'chamfer' : 'round') as 'round' | 'chamfer',
    })
  }
  if (shapeFillets.length > 0) {
    recipe.fillets = [...shapeFillets, ...(_filletFeaturesToOps(node.fillets, node.size) ?? [])]
  } else if (opts.includeOwnFillets && node.fillets && node.fillets.length > 0) {
    recipe.fillets = _filletFeaturesToOps(node.fillets, node.size)
  }

  return recipe
}

function _buildTransform(
  transform: { position: Vec3; rotation: Vec3 },
  node: DocNode,
): NodeTransform {
  const t: NodeTransform = {
    position: transform.position ?? [0, 0, 0],
    rotation: transform.rotation ?? [0, 0, 0],
  }

  // Apply mirror params as recipe transforms (only ShapeNode has params)
  if (node.type === 'shape') {
    const mirrorX = node.params?.mirrorX
    const mirrorY = node.params?.mirrorY
    const mirrorZ = node.params?.mirrorZ
    if (mirrorX || mirrorY || mirrorZ) {
      t.mirror = [mirrorX ? 1 : 0, mirrorY ? 1 : 0, mirrorZ ? 1 : 0] as Vec3
    }
  }

  return t
}

function _kindToRecipe(node: ShapeNode, transform: NodeTransform): Recipe {
  const [w, d, h] = node.size

  switch (node.kind) {
    case 'box':
      return {
        kind: 'box',
        size: [w, d, h],
        transform,
      }

    case 'cylinder': {
      const sides = node.params.sides
      const recipe: Recipe = {
        kind: 'cylinder',
        size: [w, d, h],
        transform,
      }
      if (sides && typeof sides === 'number' && sides > 0 && sides !== 32) {
        recipe.sides = sides
      }
      return recipe
    }

    case 'sphere':
      return {
        kind: 'sphere',
        size: [w, d, h],
        transform,
      }

    case 'cone': {
      const sides = node.params.sides
      const ratio = node.params.topRadiusRatio
      const recipe: Recipe = {
        kind: 'cone',
        size: [w, d, h],
        transform,
      }
      if (sides && typeof sides === 'number' && sides > 0 && sides !== 32) {
        recipe.sides = sides
      }
      if (ratio && typeof ratio === 'number') {
        recipe.topRadiusRatio = ratio
      }
      return recipe
    }

    case 'torus':
      return {
        kind: 'torus',
        size: [w, d, h],
        transform,
      }

    case 'halfSphere':
      // halfSphere = sphere cut by a box in a group recipe
      return {
        kind: 'group',
        size: [0, 0, 0],
        transform,
        children: [
          {
            kind: 'sphere',
            size: [w, d, Math.max(w, d, h)],
            transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
          },
        ],
        holes: [
          {
            kind: 'box',
            size: [w + 2, d + 2, Math.max(w, d, h) / 2 + 1],
            transform: {
              position: [0, 0, -(Math.max(w, d, h) / 2 + 1) / 2],
              rotation: [0, 0, 0],
            },
          },
        ],
      }

    case 'wedge':
    case 'roof':
    case 'roundRoof':
      // These are extruded profiles in the XZ plane
      return _extrudeRecipe(node, 'XZ')

    case 'polygon':
    case 'star':
    case 'heart':
    case 'arrow':
    case 'gear':
    case 'tube':
      return _extrudeRecipe(node, 'XY')

    case 'text':
      return _textRecipe(node)

    case 'pyramid': {
      const sides = node.params.sides
      const recipe: Recipe = {
        kind: 'pyramid',
        size: [w, d, h],
        transform,
      }
      if (sides && typeof sides === 'number' && sides > 0 && sides !== 4) {
        recipe.sides = sides
      }
      return recipe
    }

    case 'paraboloid': {
      const segments = node.params.segments
      const recipe: Recipe = {
        kind: 'paraboloid',
        size: [w, d, h],
        transform,
      }
      if (segments && typeof segments === 'number' && segments !== 32) {
        recipe.segments = segments
      }
      return recipe
    }

    case 'icosahedron':
      return {
        kind: 'icosahedron',
        size: [w, d, h],
        transform,
      }

    case 'nut': {
      // Same profile and same fit as the manifold nut (src/geometry/shapes/nut.ts): a hexagon with
      // vertices at −30° + k·60° plus a round bore, then BOTH stretched together to the w×d footprint
      // (so the preview and the filleted result are identical). Threaded nuts are rejected upstream.
      const holeRatio = typeof node.params.holeRatio === 'number' ? Math.min(0.9, Math.max(0.1, node.params.holeRatio)) : 0.55
      const R0 = 10
      const hex: number[][] = []
      for (let i = 0; i < 6; i++) { const a = (Math.PI / 3) * i - Math.PI / 6; hex.push([R0 * Math.cos(a), R0 * Math.sin(a)]) }
      const bore: number[][] = []
      for (let i = 0; i < 48; i++) { const a = (2 * Math.PI * i) / 48; bore.push([R0 * holeRatio * Math.cos(a), R0 * holeRatio * Math.sin(a)]) }
      return { kind: 'extrude', size: [w, d, h], profile: _fitRings([hex, bore], w, d, false), height: h, plane: 'XY', transform }
    }

    default:
      return {
        kind: 'box',
        size: [w, d, h],
        transform,
      }
  }
}

/** Build an extrude recipe from a shape node. Uses the shape's build logic to get the profile. */
function _extrudeRecipe(node: ShapeNode, plane: 'XY' | 'XZ'): Recipe {
  const [w, d, h] = node.size
  // For these shapes, the profile is in the XY plane and extruded along Z.
  // If plane is XZ, we need to swap d and h in the recipe.
  // Fit the profile to the exact footprint (same semantics as the manifold shapes' fitToSize),
  // so the filleted B-rep matches the unfilleted placeholder's size.
  const fw = w, fd = plane === 'XZ' ? h : d
  const profile = _fitRings(_profileForKind(node.kind, node.params, [w, d, h]), fw, fd, plane === 'XZ')
  return {
    kind: 'extrude',
    size: [w, d, h],
    profile,
    height: plane === 'XZ' ? d : h,
    plane,
  }
}

/**
 * Extract a 2D profile for an extrude recipe from a shape's params.
 * Returns rings: first ring = outer, rest = holes.
 * Each ring is an array of [x, y] points.
 */
function _profileForKind(
  kind: string,
  params: Record<string, any>,
  size: Vec3,
): number[][][] {
  switch (kind) {
    case 'polygon': {
      const sides = params.sides ?? 6
      const r = size[0] / 2
      const ring: number[][] = []
      for (let i = 0; i < sides; i++) {
        const a = (2 * Math.PI * i) / sides
        ring.push([r * Math.cos(a), r * Math.sin(a)])
      }
      return [ring]
    }

    case 'star': {
      const points = params.points ?? 5
      const innerRatio = params.innerRatio ?? 0.45
      const r = size[0] / 2
      const ring: number[][] = []
      const total = points * 2
      for (let i = 0; i < total; i++) {
        const a = Math.PI / 2 + (Math.PI * i) / points
        const rad = i % 2 === 0 ? r : r * innerRatio
        ring.push([rad * Math.cos(a), rad * Math.sin(a)])
      }
      return [ring]
    }

    case 'heart': {
      const ring: number[][] = []
      for (let i = 0; i < 64; i++) {
        const t = (2 * Math.PI * i) / 64
        const x = 16 * Math.pow(Math.sin(t), 3)
        const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)
        ring.push([x, y])
      }
      // Center the ring
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
      for (const [x, y] of ring) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
      const cx = (minX + maxX) / 2
      const cy = (minY + maxY) / 2
      return [ring.map(([x, y]) => [x - cx, y - cy])] as number[][][]
    }

    case 'arrow': {
      const headRatio = params.headRatio ?? 0.4
      const shaftWidth = params.shaftWidth ?? 0.4
      const [w, d] = size
      const headLen = w * headRatio
      const shaftLen = w - headLen
      const sw = d * shaftWidth
      const ring: number[][] = [
        [0, -sw / 2],
        [shaftLen, -sw / 2],
        [shaftLen, -d / 2],
        [w, 0],
        [shaftLen, d / 2],
        [shaftLen, sw / 2],
      ]
      // Center in X
      let minX = Infinity, maxX = -Infinity
      for (const [x] of ring) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
      }
      const cx = (minX + maxX) / 2
      return [ring.map(([x, y]) => [x - cx, y])] as number[][][]
    }

    case 'gear': {
      const teeth = params.teeth ?? 16
      const toothDepth = params.toothDepth ?? 0.18
      const rootR = size[0] / 2
      const tipR = rootR * (1 + toothDepth)
      const toothAngle = (2 * Math.PI) / teeth
      const halfTooth = toothAngle / 4
      const ring: number[][] = []
      for (let i = 0; i < teeth; i++) {
        const a = i * toothAngle
        const tipHalf = toothAngle / 8
        const a0 = a - halfTooth
        const a1 = a - tipHalf
        const a2 = a + tipHalf
        const a3 = a + halfTooth
        ring.push([rootR * Math.cos(a0), rootR * Math.sin(a0)])
        ring.push([tipR * Math.cos(a1), tipR * Math.sin(a1)])
        ring.push([tipR * Math.cos(a2), tipR * Math.sin(a2)])
        ring.push([rootR * Math.cos(a3), rootR * Math.sin(a3)])
      }
      return [ring]
    }

    case 'tube': {
      const sides = params.sides ?? 32
      const wall = params.wallThickness ?? 2
      const rOuter = size[0] / 2
      const rInner = Math.max(0.001, rOuter - wall)
      const outerRing: number[][] = []
      const innerRing: number[][] = []
      for (let i = 0; i < sides; i++) {
        const a = (2 * Math.PI * i) / sides
        outerRing.push([rOuter * Math.cos(a), rOuter * Math.sin(a)])
        innerRing.push([rInner * Math.cos(a), rInner * Math.sin(a)])
      }
      innerRing.reverse() // CW for EvenOdd
      return [outerRing, innerRing]
    }

    case 'wedge': {
      // Right triangle in XZ plane: (0,0) → (w,0) → (0,h)
      // For XZ extrude, profile is in XZ plane
      const [w, , h] = size
      const wedgeRing: number[][] = [
        [0, 0],
        [w, 0],
        [0, h],
      ]
      return [wedgeRing] as number[][][]
    }

    case 'roof': {
      // Symmetric triangle: (-w/2,0) → (w/2,0) → (0,h)
      const [w, , h] = size
      const roofRing: number[][] = [
        [-w / 2, 0],
        [w / 2, 0],
        [0, h],
      ]
      return [roofRing] as number[][][]
    }

    case 'roundRoof': {
      // Semicircle in XZ: circle of radius r centered at (0, r)
      const r = size[0] / 2
      const sides = params.sides ?? 32
      const ring: number[][] = []
      for (let i = 0; i <= sides; i++) {
        const a = Math.PI * i / sides
        ring.push([r * Math.cos(a), r + r * Math.sin(a)])
      }
      return [ring]
    }

    default:
      // Fallback: just a rectangle
      const [w, d] = size
      const rectRing: number[][] = [
        [-w / 2, -d / 2],
        [w / 2, -d / 2],
        [w / 2, d / 2],
        [-w / 2, d / 2],
      ]
      return [rectRing] as number[][][]
  }
}

/** Build an extrude recipe for text using font contours. */
function _textRecipe(node: ShapeNode): Recipe {
  const [w, d, h] = node.size
  // Text is complex — for now return a placeholder extrude.
  // The actual profile extraction from font contours would require
  // loading the font and parsing glyph shapes.
  // For now, we'll use a simple box as the profile.
  return {
    kind: 'extrude',
    size: [w, d, h],
    profile: [[
      [-w / 2, -d / 2],
      [w / 2, -d / 2],
      [w / 2, d / 2],
      [-w / 2, d / 2],
    ]] as number[][][],
    height: h,
    plane: 'XY',
  }
}

/** Convert FilletFeature[] to FilletOp[], normalizing refs by shape size. */
function _filletFeaturesToOps(
  features: { edges: FilletEdges; radius: number; style: string }[],
  normalizeBy?: Vec3,
): FilletOp[] {
  void normalizeBy // ShapeNodes normalize ref mids by size; groups keep raw local mm (see refFor in index.ts).
  return features.map(feat => ({
    radius: feat.radius,
    style: feat.style as 'round' | 'chamfer',
    edges: _filletEdgesToSelector(feat.edges, normalizeBy),
  }))
}

type FilletEdges =
  | { kind: 'all' }
  | { kind: 'top' }
  | { kind: 'bottom' }
  | { kind: 'vertical' }
  | { kind: 'refs'; refs: { mid: Vec3; dir: Vec3 }[] }

function _filletEdgesToSelector(
  edges: FilletEdges,
  normalizeBy?: Vec3,
): EdgeSelector {
  if (edges.kind === 'refs' && edges.refs) {
    return {
      kind: 'refs',
      refs: edges.refs,
      normalizeBy,
    }
  }
  return { kind: edges.kind as 'all' | 'top' | 'bottom' | 'vertical' }
}

/** Scale/translate rings so their bbox is [-w/2,w/2] × ([-d/2,d/2], or [0,d] when baseAtZero). */
function _fitRings(rings: number[][][], w: number, d: number, baseAtZero: boolean): number[][][] {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (const r of rings) for (const [x, y] of r) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  const sx = x1 > x0 ? w / (x1 - x0) : 1
  const sy = y1 > y0 ? d / (y1 - y0) : 1
  const ty = baseAtZero ? 0 : -d / 2
  return rings.map((r) => r.map(([x, y]) => [(x - x0) * sx - w / 2, (y - y0) * sy + ty]))
}
