// BoolForge — export a full Doc to various file formats.
// Uses exportManifold from evaluate.ts to get the combined geometry,
// then converts to the requested format.

import { evaluateWorld, exportManifold, getWasm } from '../geometry/evaluate'
import { meshFromManifold, exportSTLBinary, exportSTLAscii } from './stl'
import { exportOBJ, exportOBJWithMTL } from './obj'
import { export3MF, export3MFColored } from './threemf'
import { writeZip } from './zip'
import type { Doc, DocNode, GroupNode, ShapeNode } from '../model/types'

export type ExportFormat = 'stl' | 'stl-ascii' | 'obj' | '3mf' | '3mf-color' | 'obj-mtl-zip'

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
export function collectParts(doc: Doc): Array<{ name: string; id: string }> {
  const parts: Array<{ name: string; id: string }> = []
  for (const id of doc.rootOrder) {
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
  // Phase 1: local file headers + data
  const parts: Uint8Array[] = []
  const centralDirs: Uint8Array[] = []
  const offsets: number[] = []

  let offset = 0
  for (const file of files) {
    const nameBytes = new TextEncoder().encode(file.name)
    const localHeader = new Uint8Array(30 + nameBytes.length)
    const view = new DataView(localHeader.buffer)
    view.setUint32(0, 0x04034b50, true) // local file header signature
    view.setUint16(4, 20, true) // version needed
    view.setUint16(6, 0, true) // flags (no compression)
    view.setUint16(8, 0, true) // mod time
    view.setUint16(10, 0, true) // mod date
    view.setUint32(12, crc32(file.data), true) // crc32
    view.setUint32(16, file.data.length, true) // compressed size
    view.setUint32(20, file.data.length, true) // uncompressed size
    view.setUint16(24, nameBytes.length, true) // filename length
    view.setUint16(26, 0, true) // extra length
    parts.push(localHeader)
    parts.push(nameBytes)
    parts.push(file.data)
    offsets.push(offset)
    offset += 30 + nameBytes.length + file.data.length

    // Central directory entry
    const centralDir = new Uint8Array(46 + nameBytes.length)
    const cView = new DataView(centralDir.buffer)
    cView.setUint32(0, 0x02014b50, true) // central dir signature
    cView.setUint16(4, 20, true) // version made by
    cView.setUint16(6, 20, true) // version needed
    cView.setUint16(8, 0, true) // flags
    cView.setUint16(10, 0, true) // compression (store)
    cView.setUint16(12, 0, true) // mod time
    cView.setUint16(14, 0, true) // mod date
    cView.setUint32(16, crc32(file.data), true) // crc32
    cView.setUint32(20, file.data.length, true) // compressed size
    cView.setUint32(24, file.data.length, true) // uncompressed size
    cView.setUint16(28, nameBytes.length, true) // filename length
    cView.setUint16(30, 0, true) // extra length
    cView.setUint16(32, 0, true) // comment length
    cView.setUint16(34, 0, true) // disk number start
    cView.setUint16(36, 0, true) // internal attrs
    cView.setUint32(38, 0, true) // external attrs
    cView.setUint32(42, offset, true) // relative offset of local header
    centralDirs.push(centralDir)
    centralDirs.push(nameBytes)
  }

  // Central directory offset
  const cdOffset = offset
  for (const cd of centralDirs) {
    parts.push(cd)
    offset += cd.length
  }

  // End of central directory record
  const eocd = new Uint8Array(22)
  const eView = new DataView(eocd.buffer)
  eView.setUint32(0, 0x06054b50, true) // end of central dir signature
  eView.setUint16(4, 0, true) // disk number
  eView.setUint16(6, 0, true) // disk with central dir
  eView.setUint16(8, files.length, true) // entries on this disk
  eView.setUint16(10, files.length, true) // total entries
  eView.setUint32(12, cdOffset, true) // central dir offset
  eView.setUint32(16, offset - cdOffset, true) // central dir size
  eView.setUint16(20, 0, true) // comment length

  parts.push(eocd)
  return concatUint8(parts)
}

/** Simple CRC32 lookup table + computation. */
const CRC_TABLE: number[] = (() => {
  const table: number[] = []
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function concatUint8(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0)
  const result = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    result.set(p, offset)
    offset += p.length
  }
  return result
}

/**
 * Export each top-level non-hole node as a separate .stl file in a zip.
 * Returns { data: ArrayBuffer, filename: string, mime: 'application/zip' }.
 */
export function exportPartsZip(
  doc: Doc,
  format: 'stl' | 'stl-ascii' = 'stl',
): ExportResult {
  const parts = collectParts(doc)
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
