// BoolForge — STL import / export.
// Binary STL: 80-byte header + uint32 triangle count + per-triangle normal
// (3×float32) + 3 vertices (3×float32) + uint16 attribute.
// ASCII STL: human-readable "solid … / facet normal … / endloop / endsolid …"

import type { Doc } from '../model/types'

// ── mesh helpers ────────────────────────────────────────────────────────────

/**
 * Extract positions + indices from a manifold-3d mesh (getMesh()).
 * The manifold module exposes vertProperties (stride=numProp) and triVerts.
 */
export interface TriMesh {
  positions: Float32Array
  indices: Uint32Array
}

export function meshFromManifold(m: any): TriMesh {
  const mesh = m.getMesh()
  const numProp = mesh.numProp
  const vertCount = mesh.numVert
  const positions = new Float32Array(vertCount * 3)
  for (let i = 0; i < vertCount; i++) {
    const o = i * numProp
    positions[i * 3]     = mesh.vertProperties[o]
    positions[i * 3 + 1] = mesh.vertProperties[o + 1]
    positions[i * 3 + 2] = mesh.vertProperties[o + 2]
  }
  const indices = new Uint32Array(mesh.triVerts)
  return { positions, indices }
}

// ── binary STL export ───────────────────────────────────────────────────────

/**
 * Build a binary STL ArrayBuffer from a TriMesh.
 * `name` is truncated to 79 chars for the header.
 */
export function exportSTLBinary(mesh: TriMesh, name = 'boolforge'): ArrayBuffer {
  const triCount = mesh.indices.length / 3
  const headerLen = 80
  const recordLen = 50 // 12 floats (normal + 3 verts) + uint16
  const byteLen = headerLen + 4 + triCount * recordLen

  const buffer = new ArrayBuffer(byteLen)
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)

  // 80-byte header
  const encoder = new TextEncoder()
  const nameBytes = encoder.encode(name.slice(0, 79))
  bytes.set(nameBytes, 0)
  let pos = 80

  // uint32 triangle count
  view.setUint32(pos, triCount, true)
  pos += 4

  // Per-triangle records
  for (let t = 0; t < triCount; t++) {
    const i0 = mesh.indices[t * 3] * 3
    const i1 = mesh.indices[t * 3 + 1] * 3
    const i2 = mesh.indices[t * 3 + 2] * 3

    // Normal (compute from triangle)
    const ax = mesh.positions[i1 + 0] - mesh.positions[i0 + 0]
    const ay = mesh.positions[i1 + 1] - mesh.positions[i0 + 1]
    const az = mesh.positions[i1 + 2] - mesh.positions[i0 + 2]
    const bx = mesh.positions[i2 + 0] - mesh.positions[i0 + 0]
    const by = mesh.positions[i2 + 1] - mesh.positions[i0 + 1]
    const bz = mesh.positions[i2 + 2] - mesh.positions[i0 + 2]
    const nx = ay * bz - az * by
    const ny = az * bx - ax * bz
    const nz = ax * by - ay * bx
    view.setFloat32(pos, nx, true); pos += 4
    view.setFloat32(pos, ny, true); pos += 4
    view.setFloat32(pos, nz, true); pos += 4

    // Vertex 1
    view.setFloat32(pos, mesh.positions[i0 + 0], true); pos += 4
    view.setFloat32(pos, mesh.positions[i0 + 1], true); pos += 4
    view.setFloat32(pos, mesh.positions[i0 + 2], true); pos += 4
    // Vertex 2
    view.setFloat32(pos, mesh.positions[i1 + 0], true); pos += 4
    view.setFloat32(pos, mesh.positions[i1 + 1], true); pos += 4
    view.setFloat32(pos, mesh.positions[i1 + 2], true); pos += 4
    // Vertex 3
    view.setFloat32(pos, mesh.positions[i2 + 0], true); pos += 4
    view.setFloat32(pos, mesh.positions[i2 + 1], true); pos += 4
    view.setFloat32(pos, mesh.positions[i2 + 2], true); pos += 4

    // Attribute byte count
    view.setUint16(pos, 0, true); pos += 2
  }

  return buffer
}

// ── ASCII STL export ────────────────────────────────────────────────────────

export function exportSTLAscii(mesh: TriMesh, name = 'boolforge'): string {
  const triCount = mesh.indices.length / 3
  const lines: string[] = [`solid ${name}`]

  for (let t = 0; t < triCount; t++) {
    const i0 = mesh.indices[t * 3] * 3
    const i1 = mesh.indices[t * 3 + 1] * 3
    const i2 = mesh.indices[t * 3 + 2] * 3

    // Normal
    const ax = mesh.positions[i1 + 0] - mesh.positions[i0 + 0]
    const ay = mesh.positions[i1 + 1] - mesh.positions[i0 + 1]
    const az = mesh.positions[i1 + 2] - mesh.positions[i0 + 2]
    const bx = mesh.positions[i2 + 0] - mesh.positions[i0 + 0]
    const by = mesh.positions[i2 + 1] - mesh.positions[i0 + 1]
    const bz = mesh.positions[i2 + 2] - mesh.positions[i0 + 2]
    const nx = ay * bz - az * by
    const ny = az * bx - ax * bz
    const nz = ax * by - ay * bx

    lines.push(
      `  facet normal ${nx} ${ny} ${nz}`,
      '    outer loop',
      `      vertex ${mesh.positions[i0 + 0]} ${mesh.positions[i0 + 1]} ${mesh.positions[i0 + 2]}`,
      `      vertex ${mesh.positions[i1 + 0]} ${mesh.positions[i1 + 1]} ${mesh.positions[i1 + 2]}`,
      `      vertex ${mesh.positions[i2 + 0]} ${mesh.positions[i2 + 1]} ${mesh.positions[i2 + 2]}`,
      '    endloop',
      '  endfacet',
    )
  }

  lines.push(`endsolid ${name}`)
  return lines.join('\n')
}

// ── STL parsing ─────────────────────────────────────────────────────────────

interface ParsedMesh {
  positions: number[]
  indices: number[]
}

/**
 * Detect whether an STL file is binary or ASCII by checking the byte length
 * against the binary formula: 84 + 50 * n == byteLength.
 */
function isBinarySTL(data: ArrayBuffer): boolean {
  const byteLen = data.byteLength
  if (byteLen < 84) return false
  // Check if byteLen matches the binary formula for some integer n
  const remainder = byteLen - 84
  if (remainder % 50 !== 0) return false
  return true
}

/**
 * Parse an ASCII STL file. Returns { positions, indices } arrays.
 */
function parseSTLAscii(text: string): ParsedMesh {
  const positions: number[] = []
  const indices: number[] = []
  const vertexStack: number[] = []

  const lines = text.split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.startsWith('vertex')) {
      const parts = trimmed.split(/\s+/)
      vertexStack.push(parseFloat(parts[1]))
      vertexStack.push(parseFloat(parts[2]))
      vertexStack.push(parseFloat(parts[3]))
      if (vertexStack.length >= 9) {
        // 3 vertices collected (9 numbers)
        const base = vertexStack.length - 9
        const v0 = indices.length
        indices.push(v0, v0 + 1, v0 + 2)
        positions.push(...vertexStack.slice(base, base + 9))
        vertexStack.length = base
      }
    }
  }
  return { positions, indices }
}

/**
 * Parse a binary STL file. Returns { positions, indices } arrays.
 */
function parseSTLBinary(data: ArrayBuffer): ParsedMesh {
  const view = new DataView(data)
  const byteLen = data.byteLength
  const triCount = (byteLen - 84) / 50
  const positions: number[] = []
  const indices: number[] = []

  let pos = 84 // skip header
  for (let t = 0; t < triCount; t++) {
    // Skip normal (3 floats)
    pos += 12
    // 3 vertices
    for (let v = 0; v < 3; v++) {
      positions.push(view.getFloat32(pos, true)); pos += 4
      positions.push(view.getFloat32(pos, true)); pos += 4
      positions.push(view.getFloat32(pos, true)); pos += 4
    }
    const base = positions.length / 3 - 3
    indices.push(base, base + 1, base + 2)
    pos += 2 // attribute bytes
  }

  return { positions, indices }
}

/**
 * Weld duplicate vertices by quantizing to `precision` and deduplicating
 * with a Map. Returns a new { positions, indices } suitable for manifold.
 */
function weldVertices(
  positions: number[],
  indices: number[],
  precision = 1e-5,
): ParsedMesh {
  const map = new Map<string, number>()
  const welded: number[] = []
  const weldedIndices: number[] = []

  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i]
    const px = Math.round(positions[idx * 3] / precision) * precision
    const py = Math.round(positions[idx * 3 + 1] / precision) * precision
    const pz = Math.round(positions[idx * 3 + 2] / precision) * precision
    const key = `${px},${py},${pz}`

    if (map.has(key)) {
      weldedIndices.push(map.get(key)!)
    } else {
      const newIdx = welded.length / 3
      map.set(key, newIdx)
      welded.push(px, py, pz)
      weldedIndices.push(newIdx)
    }
  }

  return { positions: welded, indices: weldedIndices }
}

/**
 * Parse an STL file (auto-detects binary vs ASCII) and weld duplicate
 * vertices. Returns { positions, indices }.
 */
export function parseSTL(data: ArrayBuffer): ParsedMesh {
  let parsed: ParsedMesh
  if (isBinarySTL(data)) {
    parsed = parseSTLBinary(data)
  } else {
    const text = new TextDecoder().decode(data)
    if (
      !text.startsWith('solid') &&
      !text.includes('facet')
    ) {
      throw new Error('Not a valid ASCII STL: missing "solid" header and "facet" keywords')
    }
    parsed = parseSTLAscii(text)
  }
  return weldVertices(parsed.positions, parsed.indices)
}
