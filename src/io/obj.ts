// BoolForge — OBJ import / export.
// OBJ is a simple text format: "v" for vertices, "f" for faces.
// Supports f a/b/c, f a//c, f a, and polygon fan triangulation.

import type { Vec3 } from '../model/types'

// ── OBJ export ──────────────────────────────────────────────────────────────

/**
 * Export a TriMesh as an OBJ string.
 * Vertices are 1-indexed in face references.
 */
export interface TriMesh {
  positions: Float32Array
  indices: Uint32Array
}

export function exportOBJ(mesh: TriMesh, name = 'boolforge'): string {
  const lines: string[] = [`# ${name}`]

  for (let i = 0; i < mesh.positions.length; i += 3) {
    lines.push(
      `v ${mesh.positions[i]} ${mesh.positions[i + 1]} ${mesh.positions[i + 2]}`,
    )
  }

  for (let t = 0; t < mesh.indices.length / 3; t++) {
    const i0 = mesh.indices[t * 3] + 1
    const i1 = mesh.indices[t * 3 + 1] + 1
    const i2 = mesh.indices[t * 3 + 2] + 1
    lines.push(`f ${i0} ${i1} ${i2}`)
  }

  return lines.join('\n')
}

// ── OBJ parsing ─────────────────────────────────────────────────────────────

interface ParsedMesh {
  positions: number[]
  indices: number[]
}

/**
 * Parse OBJ text into { positions, indices }.
 * Handles:
 *   - v x y z
 *   - f a     (single vertex)
 *   - f a b   (edge, skipped)
 *   - f a b c (triangle)
 *   - f a b c d (quad → fan triangulation: abc, acd)
 *   - f a/b/c, f a//c, f a/b (with texture/normal indices, ignored)
 *   - Negative indices are supported (relative to end).
 */
export function parseOBJ(text: string): ParsedMesh {
  const positions: number[] = []
  const indices: number[] = []
  const vertexLines: string[] = []

  const lines = text.split(/\r?\n/)
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue

    const parts = line.split(/\s+/)
    const type = parts[0]

    if (type === 'v') {
      // v x y z
      if (parts.length >= 4) {
        const x = parseFloat(parts[1])
        const y = parseFloat(parts[2])
        const z = parseFloat(parts[3])
        if (!isNaN(x) && !isNaN(y) && !isNaN(z)) {
          positions.push(x, y, z)
          vertexLines.push(line)
        }
      }
    } else if (type === 'f') {
      // f ... — collect vertex references
      const refs = parts.slice(1) // skip 'f'
      if (refs.length < 3) continue

      // Parse all vertex references
      const verts: number[] = []
      for (const ref of refs) {
        const idx = parseVertexRef(ref, positions.length)
        if (idx >= 0) verts.push(idx)
      }

      if (verts.length < 3) continue

      // Fan triangulation for polygons
      for (let i = 1; i < verts.length - 1; i++) {
        indices.push(verts[0], verts[i], verts[i + 1])
      }
    }
  }

  return { positions, indices }
}

/**
 * Parse a single OBJ vertex reference like "a/b/c" or "a//c" or "a".
 * Returns a 0-based index into the positions array.
 * Negative indices are relative to the end.
 */
function parseVertexRef(ref: string, vertexCount: number): number {
  const slashParts = ref.split('/')
  const idxStr = slashParts[0]
  if (!idxStr) return -1

  let idx = parseInt(idxStr, 10)
  if (isNaN(idx)) return -1

  // OBJ uses 1-based indexing
  idx -= 1

  // Handle negative indices
  if (idx < 0) {
    idx = vertexCount + idx
  }

  return idx
}
