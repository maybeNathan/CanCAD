// BoolForge — export a full Doc to various file formats.
// Uses exportManifold from evaluate.ts to get the combined geometry,
// then converts to the requested format.

import { evaluateWorld, exportManifold, getWasm } from '../geometry/evaluate'
import { writeZip, crc32 } from './zip'
import { meshFromManifold, exportSTLBinary, exportSTLAscii } from './stl'
import { exportOBJ, exportOBJWithMTL } from './obj'
import { export3MF, export3MFColored } from './threemf'
import { flushBrep, getBrepApi } from '../geometry/brepRouting'
import { flushShells, shellsPending } from '../geometry/shellRouting'
import type { Doc, DocNode, GroupNode, ShapeNode } from '../model/types'

export type ExportFormat = 'stl' | 'stl-ascii' | 'obj' | '3mf' | '3mf-color' | 'obj-mtl-zip' | 'step'

export interface ExportResult {
  data: ArrayBuffer | string | Uint8Array
  filename: string
  mime: string
}

/**
 * Export the selected nodes (or all top-level non-hidden non-hole nodes)
 * from a Doc into the requested format.
 */
export async function exportDoc(
  doc: Doc,
  format: ExportFormat,
  ids?: string[],
): Promise<ExportResult> {
  // File name: the design name, or the single selected part's name.
  const singleName =
    ids && ids.length === 1 && doc.nodes[ids[0]] ? doc.nodes[ids[0]].name : null
  const baseName = sanitizeFilename((singleName ?? doc.name) || 'untitled')

  // Await in-flight B-rep fillets and shell jobs so the exported geometry matches what the user
  // sees (and is never the solid placeholder of a part that's still being shelled).
  await settleAsyncGeometry(doc)

  if (format === 'step') {
    const api = getBrepApi()
    if (!api) throw new Error('STEP export requires the B-rep API')
    const partIds = ids ?? collectParts(doc).map((p) => p.id)
    if (partIds.length === 0) throw new Error('Nothing to export')
    const data = await api.step(doc, partIds)
    return {
      data,
      filename: `${baseName}.step`,
      mime: 'application/step',
    }
  }

  const manifold = exportManifold(doc, ids)
  const mesh = meshFromManifold(manifold)
  manifold.delete()

  if (mesh.positions.length === 0) {
    throw new Error('Nothing to export')
  }

  const filename = `${baseName}.${formatExt(format)}`

  switch (format) {
    case 'stl':
      return {
        data: exportSTLBinary(mesh, baseName),
        filename,
        mime: 'application/sla',
      }
    case 'stl-ascii':
      return {
        data: exportSTLAscii(mesh, baseName),
        filename,
        mime: 'text/plain',
      }
    case 'obj':
      return {
        data: exportOBJ(mesh, baseName),
        filename,
        mime: 'model/obj',
      }
    case '3mf':
      return {
        data: export3MF(mesh, baseName),
        filename,
        mime: 'model/3mf',
      }
    case '3mf-color': {
      const data = export3MFColored(doc, ids)
      return {
        data,
        filename: `${baseName}.3mf`,
        mime: 'model/3mf',
      }
    }
    case 'obj-mtl-zip': {
      const { obj, mtl } = exportOBJWithMTL(doc, ids)
      const zipEntries = [
        { name: `${sanitizeFilename(doc.name || 'untitled')}.obj`, data: new TextEncoder().encode(obj) },
        { name: `${sanitizeFilename(doc.name || 'untitled')}.mtl`, data: new TextEncoder().encode(mtl) },
      ]
      return {
        data: writeZip(zipEntries).buffer as ArrayBuffer,
        filename: `${baseName}.zip`,
        mime: 'application/zip',
      }
    }
  }
}

// ── helpers ─────────────────────────────────────────────────────────────────

function formatExt(format: ExportFormat): string {
  switch (format) {
    case 'stl':
      return 'stl'
    case 'stl-ascii':
      return 'stl'
    case 'obj':
      return 'obj'
    case '3mf':
      return '3mf'
    case '3mf-color':
      return '3mf'
    case 'obj-mtl-zip':
      return 'zip'
    case 'step':
      return 'step'
  }
}

/**
 * Sanitize a filename: replace characters that are problematic in file
 * systems, limit length.
 */
function sanitizeFilename(name: string): string {
  return name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .slice(0, 100)
}

// ── Per-part export: each top-level non-hole node → separate .stl in a zip ──

/**
 * Collect all top-level non-hole nodes. For groups, the whole group geometry
 * is exported as one part (the group is evaluated as a unit).
 */
export function collectParts(doc: Doc, ids?: string[]): Array<{ name: string; id: string }> {
  const parts: Array<{ name: string; id: string }> = []
  for (const id of ids ?? doc.rootOrder) {
    const n = doc.nodes[id]
    if (!n || n.hidden || n.hole) continue
    parts.push({ name: n.name, id })
  }
  return parts
}

/**
 * Build a minimal ZIP archive containing one .stl file per part.
 * ZIP format: local file header + data + central dir + end record.
 * No compression (store mode, method 0) to keep it dependency-free.
 */
export function buildZip(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  return writeZip(files)
}
export { crc32 }

/** Wait for fillets (OpenCascade worker) and shells (shell worker). Evaluating the visible parts
 *  issues any shell jobs that haven't started; repeat until nothing is pending (a shell may only
 *  start once the fillet mesh under it has landed). */
export async function settleAsyncGeometry(doc: Doc): Promise<void> {
  await flushBrep(doc)
  for (let round = 0; round < 4; round++) {
    for (const id of doc.rootOrder) {
      const n = doc.nodes[id]
      if (!n || n.hidden) continue
      try {
        evaluateWorld(doc, id).delete()
      } catch {
        // evaluation errors surface again in the real export pass
      }
    }
    if (!shellsPending()) return
    await flushShells()
    await flushBrep(doc)
  }
}

export async function exportPartsZip(
  doc: Doc,
  format: 'stl' | 'stl-ascii' = 'stl',
  ids?: string[],
): Promise<ExportResult> {
  // Ensure B-rep fillet meshes and shells are ready before evaluating part geometry.
  await settleAsyncGeometry(doc)

  // `ids` filters which top-level parts are zipped (default: all visible).
  const parts = collectParts(doc, ids)
  if (parts.length === 0) {
    throw new Error('No parts to export')
  }

  const wasm = getWasm()
  const files: Array<{ name: string; data: Uint8Array }> = []

  for (const part of parts) {
    const manifold = evaluateWorld(doc, part.id)
    const mesh = meshFromManifold(manifold)
    manifold.delete()

    if (mesh.positions.length === 0) continue

    const safeName = sanitizeFilename(part.name)
    const stlData: Uint8Array =
      format === 'stl'
        ? new Uint8Array(exportSTLBinary(mesh, safeName))
        : new Uint8Array(new TextEncoder().encode(exportSTLAscii(mesh, safeName)))

    files.push({ name: `${safeName}.stl`, data: stlData })
  }

  if (files.length === 0) {
    throw new Error('All parts had empty geometry')
  }

  const zipData = buildZip(files)
  return {
    data: zipData.buffer as ArrayBuffer,
    filename: `${sanitizeFilename(doc.name || 'untitled')}_parts.zip`,
    mime: 'application/zip',
  }
}
