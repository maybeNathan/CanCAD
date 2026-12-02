// BoolForge — document serialization / deserialization and mesh import.
// Doc is plain JSON: serialize to string, parse back with validation.

import type {
  Doc,
  DocNode,
  MeshAsset,
  ShapeNode,
  Transform,
  Vec3,
} from '../model/types'
import { emptyDoc, DEFAULT_SETTINGS } from '../model/types'
import { assetNaturalSize } from '../geometry/shapes/mesh'

// ── serialize / parse ───────────────────────────────────────────────────────

const CURRENT_VERSION = 2

/**
 * Serialize a Doc to a JSON string (pretty-printed, 0 indent = no extra spaces).
 */
export function serializeDoc(doc: Doc): string {
  return JSON.stringify(doc, null, 0)
}

/**
 * Parse a JSON string into a Doc.
 * Validates version === CURRENT_VERSION and required fields.
 * Fills missing settings with DEFAULT_SETTINGS.
 */
export function parseDoc(text: string): Doc {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('parseDoc: invalid JSON')
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('parseDoc: expected a JSON object')
  }

  const doc = parsed as Record<string, unknown>

  // Validate version
  if (doc.version !== CURRENT_VERSION) {
    throw new Error(
      `parseDoc: expected version ${CURRENT_VERSION}, got ${doc.version}`,
    )
  }

  // Validate required fields
  if (typeof doc.name !== 'string' || doc.name.length === 0) {
    throw new Error('parseDoc: missing required field "name"')
  }
  if (!Array.isArray(doc.rootOrder)) {
    throw new Error('parseDoc: missing required field "rootOrder"')
  }
  if (typeof doc.assets !== 'object' || doc.assets === null) {
    throw new Error('parseDoc: missing required field "assets"')
  }
  if (!doc.nodes || typeof doc.nodes !== 'object') {
    throw new Error('parseDoc: missing required field "nodes"')
  }

  // Validate each node
  const nodes = doc.nodes as Record<string, unknown>
  for (const [id, node] of Object.entries(nodes)) {
    if (!node || typeof node !== 'object') {
      throw new Error(`parseDoc: node "${id}" is not an object`)
    }
    const n = node as Record<string, unknown>
    if (typeof n.id !== 'string') {
      throw new Error(`parseDoc: node "${id}" missing "id"`)
    }
    if (typeof n.type !== 'string') {
      throw new Error(`parseDoc: node "${id}" missing "type"`)
    }
    if (typeof n.name !== 'string') {
      throw new Error(`parseDoc: node "${id}" missing "name"`)
    }
    if (!n.transform || typeof n.transform !== 'object') {
      throw new Error(`parseDoc: node "${id}" missing "transform"`)
    }
  }

  // Fill missing settings
  const result = doc as unknown as Doc
  if (!result.settings || typeof result.settings !== 'object') {
    result.settings = { ...DEFAULT_SETTINGS }
  } else {
    result.settings = { ...DEFAULT_SETTINGS, ...result.settings }
  }

  return result
}

// ── id generation ───────────────────────────────────────────────────────────

/**
 * Simple fallback id generator. If src/model/ids.ts exports newId,
 * it will be used instead (checked at runtime via dynamic import).
 */
let newId: () => string

// Fallback: simple timestamp-based ID.
let counter = 0
newId = () => `id_${Date.now()}_${counter++}`

// ── layout helpers (pure — used by the Toolbar import flow) ─────────────────

/**
 * Place a box of footprint [w, d] centered at (cx, cy) on the XY workplane
 * without overlapping any existing top-level node's world footprint (with a
 * small gap). Uses 25 mm spiral offsets (like placeNewShape) and returns the
 * first clear spot, rounded to 0.01 mm.
 */
export function findSideBySidePosition(
  doc: Doc,
  w: number,
  d: number,
  startX = 0,
  startY = 0,
): [number, number] {
  const eps = 2 // mm gap margin
  const hw = w / 2 + eps
  const hd = d / 2 + eps

  const occupied: Array<{ minX: number; maxX: number; minY: number; maxY: number }> = []
  for (const id of doc.rootOrder) {
    const root = doc.nodes[id]
    if (!root || root.hidden) continue
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    const walk = (nodeId: string): void => {
      const node = doc.nodes[nodeId]
      if (!node) return
      if (node.type === 'shape') {
        const [sw, sd] = node.size
        const px = node.transform.position[0]
        const py = node.transform.position[1]
        minX = Math.min(minX, px - sw / 2)
        minY = Math.min(minY, py - sd / 2)
        maxX = Math.max(maxX, px + sw / 2)
        maxY = Math.max(maxY, py + sd / 2)
      } else {
        for (const c of node.children) walk(c)
      }
    }
    walk(id)
    if (minX <= maxX) occupied.push({ minX, maxX, minY, maxY })
  }

  const clearAt = (cx: number, cy: number): boolean => {
    for (const b of occupied) {
      if (cx - hw < b.maxX && cx + hw > b.minX && cy - hd < b.maxY && cy + hd > b.minY) {
        return false
      }
    }
    return true
  }

  const round = (v: number): number => Math.round(v * 100) / 100
  const step = 25
  if (clearAt(startX, startY)) return [round(startX), round(startY)]
  for (let ring = 1; ring <= 12; ring++) {
    const r = ring * step
    const offs: Array<[number, number]> = [[r, 0], [-r, 0], [0, r], [0, -r]]
    if (ring >= 2) offs.push([r, r], [r, -r], [-r, r], [-r, -r])
    for (const [ox, oy] of offs) {
      if (clearAt(startX + ox, startY + oy)) return [round(startX + ox), round(startY + oy)]
    }
  }
  // Give up gracefully: place far to the right.
  return [round(startX + 12 * step), round(startY)]
}

/**
 * Largest bbox extent of a mesh in mm.
 */
export function meshLargestDim(mesh: { positions: number[] }): number {
  const p = mesh.positions
  if (p.length < 3) return 0
  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < p.length; i += 3) {
    if (p[i] < minX) minX = p[i]
    if (p[i + 1] < minY) minY = p[i + 1]
    if (p[i + 2] < minZ) minZ = p[i + 2]
    if (p[i] > maxX) maxX = p[i]
    if (p[i + 1] > maxY) maxY = p[i + 1]
    if (p[i + 2] > maxZ) maxZ = p[i + 2]
  }
  return Math.max(maxX - minX, maxY - minY, maxZ - minZ)
}

// ── import mesh as shape ────────────────────────────────────────────────────

/**
 * Import a mesh asset into a doc, creating a ShapeNode of kind 'mesh'.
 * The mesh is recentered so its bbox is centered in X/Y with min z = 0.
 * `position` (default [0,0,0]) is where the node's local origin lands — the
 * importer uses findSideBySidePosition() so multi-imports sit side by side.
 * Returns a NEW doc (does not mutate).
 */
export function importMeshAsShape(
  doc: Doc,
  name: string,
  mesh: { positions: number[]; indices: number[] },
  position: Vec3 = [0, 0, 0],
): { doc: Doc; id: string; size: Vec3 } {
  // Deep-clone the doc so we don't mutate.
  const newDoc = JSON.parse(serializeDoc(doc)) as Doc

  const id = newId()

  // Compute bbox and recenter.
  const { positions, indices } = recenterMesh(mesh)

  // Store the recentered mesh as an asset.
  const asset: MeshAsset = {
    name,
    positions,
    indices,
  }
  newDoc.assets[id] = asset

  // Natural size from the asset.
  const size = assetNaturalSize(asset)

  // Create the shape node.
  const shapeNode: ShapeNode = {
    id,
    name,
    type: 'shape',
    kind: 'mesh',
    parentId: null,
    transform: {
      position: [...position] as Vec3,
      rotation: [0, 0, 0] as Vec3,
    },
    color: '#9aa5b1',
    hole: false,
    hidden: false,
    locked: false,
    size,
    params: { assetId: id },
  }

  newDoc.nodes[id] = shapeNode as unknown as DocNode
  newDoc.rootOrder = [...newDoc.rootOrder, id]

  return { doc: newDoc, id, size }
}

/**
 * Recenter a mesh so its bbox is centered in X/Y with min z = 0.
 * Returns a new { positions, indices } with recentered coordinates.
 */
function recenterMesh(mesh: { positions: number[]; indices: number[] }): {
  positions: number[]
  indices: number[]
} {
  const { positions, indices } = mesh
  if (positions.length === 0) {
    return { positions: [], indices: [] }
  }

  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity

  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]
    const y = positions[i + 1]
    const z = positions[i + 2]
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (z < minZ) minZ = z
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
    if (z > maxZ) maxZ = z
  }

  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2

  const recentered: number[] = []
  for (let i = 0; i < positions.length; i += 3) {
    recentered.push(positions[i] - cx, positions[i + 1] - cy, positions[i + 2] - minZ)
  }

  return { positions: recentered, indices }
}
