// BoolForge — export a full Doc to various file formats.
// Uses exportManifold from evaluate.ts to get the combined geometry,
// then converts to the requested format.

import { exportManifold } from '../geometry/evaluate'
import { meshFromManifold, exportSTLBinary, exportSTLAscii } from './stl'
import { exportOBJ } from './obj'
import { export3MF } from './threemf'
import type { Doc } from '../model/types'

export type ExportFormat = 'stl' | 'stl-ascii' | 'obj' | '3mf'

export interface ExportResult {
  data: ArrayBuffer | string | Uint8Array
  filename: string
  mime: string
}

/**
 * Export the selected nodes (or all top-level non-hidden non-hole nodes)
 * from a Doc into the requested format.
 */
export function exportDoc(
  doc: Doc,
  format: ExportFormat,
  ids?: string[],
): ExportResult {
  const baseName = sanitizeFilename(doc.name || 'untitled')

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
