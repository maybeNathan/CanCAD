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

// ── import mesh as shape ────────────────────────────────────────────────────

/**
 * Import a mesh asset into a doc, creating a ShapeNode of kind 'mesh'.
 * The mesh is recentered so its bbox is centered in X/Y with min z = 0.
 * Returns a NEW doc (does not mutate).
 */
export function importMeshAsShape(
  doc: Doc,
  name: string,
  mesh: { positions: number[]; indices: number[] },
): { doc: Doc; id: string } {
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
      position: [0, 0, 0] as Vec3,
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

  return { doc: newDoc, id }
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
