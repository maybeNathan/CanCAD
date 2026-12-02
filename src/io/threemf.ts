// BoolForge — minimal 3MF export.
// A 3MF file is a ZIP archive containing:
//   [Content_Types].xml
//   _rels/.rels
//   3D/3dmodel.model   (an XML package with one mesh object + one build item)
//
// Uses the STORE-only zip writer from ./zip.ts.

import { writeZip } from './zip'
import type { TriMesh } from './stl'
import { evaluateWorld, getWasm } from '../geometry/evaluate'
import { meshFromManifold } from './stl'
import type { Doc, DocNode, GroupNode, ShapeNode } from '../model/types'

const NS_3MF = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02'
const NS_BUILD = 'http://schemas.microsoft.com/3dmanufacturing/build/2015/02'
const NS_CRC = 'http://schemas.microsoft.com/3dmanufacturing/crc/2015/02'

/**
 * Export a TriMesh as a 3MF ArrayBuffer (a valid ZIP/3MF).
 * Unit is millimeters. One object, one build item.
 */
export function export3MF(mesh: TriMesh, name = 'boolforge'): Uint8Array {
  const xml = build3MFModel(mesh, name)
  const zipEntries = [
    { name: '[Content_Types].xml', data: stringToBytes(CONTENT_TYPES_XML) },
    { name: '_rels/.rels', data: stringToBytes(RELS_XML) },
    { name: '3D/3dmodel.model', data: stringToBytes(xml) },
  ]
  return writeZip(zipEntries)
}

// ── XML snippets ────────────────────────────────────────────────────────────

const CONTENT_TYPES_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
  '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
  '  <Default Extension="xml" ContentType="application/xml"/>',
  '  <Override PartName="/3D/3dmodel.model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>',
  '</Types>',
].join('\n')

const RELS_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
  '  <Relationship Id="rId1" Type="#3mf" Target="3D/3dmodel.model"/>',
  '</Relationships>',
].join('\n')

/**
 * Build the 3D/3dmodel.xml content for a mesh.
 * The mesh is written as a <mesh> element with <triangle> children.
 * A single <build> item references the object.
 */
function build3MFModel(mesh: TriMesh, name: string): string {
  const triCount = mesh.indices.length / 3

  // Build <vertex> and <triangle> elements.
  const vertices: string[] = []
  for (let i = 0; i < mesh.positions.length; i += 3) {
    vertices.push(
      `      <vertex x="${mesh.positions[i]}" y="${mesh.positions[i + 1]}" z="${mesh.positions[i + 2]}"/>`,
    )
  }
  const triangles: string[] = []
  for (let t = 0; t < triCount; t++) {
    const i0 = mesh.indices[t * 3]
    const i1 = mesh.indices[t * 3 + 1]
    const i2 = mesh.indices[t * 3 + 2]
    triangles.push(
      `      <triangle vertexIds="${i0} ${i1} ${i2}"/>`,
    )
  }

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<model unit="millimeter" xmlns="${NS_3MF}">`,
    '  <resources>',
    `    <object id="0" type="model" name="${escapeXml(name)}" buildId="0">`,
    '      <mesh>',
    ...vertices,
    ...triangles,
    '      </mesh>',
    '    </object>',
    '  </resources>',
    '  <build>',
    '    <item objectId="0"/>',
    '  </build>',
    '</model>',
  ].join('\n')

  return xml
}

// ── helpers ─────────────────────────────────────────────────────────────────

function stringToBytes(s: string): Uint8Array {
  return new TextEncoder().encode(s)
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

// ── Colored multi-part 3MF ────────────────────────────────────────────────────

/**
 * Collect top-level non-hole, non-hidden nodes (shapes and groups).
 * Groups are treated as a single part with the group's color.
 */
function collectVisibleParts(doc: Doc, ids?: string[]): Array<{ id: string; name: string; color: string }> {
  const target = ids ?? doc.rootOrder
  const parts: Array<{ id: string; name: string; color: string }> = []
  for (const id of target) {
    const n = doc.nodes[id]
    if (!n || n.hidden || n.hole) continue
    parts.push({ id, name: n.name, color: n.color })
  }
  return parts
}

/**
 * Convert a CSS hex color (#RRGGBB) to 3MF displaycolor (#RRGGBBFF).
 */
function cssTo3mfColor(css: string): string {
  if (css.length === 7) return css + 'ff' // opaque alpha
  if (css.length === 9) return css // already has alpha
  return '#000000ff' // fallback
}

/**
 * Build the <mesh> XML for a TriMesh.
 */
function buildMeshXML(mesh: TriMesh): string {
  const triCount = mesh.indices.length / 3
  const vertices: string[] = []
  for (let i = 0; i < mesh.positions.length; i += 3) {
    vertices.push(
      `      <vertex x="${mesh.positions[i]}" y="${mesh.positions[i + 1]}" z="${mesh.positions[i + 2]}"/>`,
    )
  }
  const triangles: string[] = []
  for (let t = 0; t < triCount; t++) {
    const i0 = mesh.indices[t * 3]
    const i1 = mesh.indices[t * 3 + 1]
    const i2 = mesh.indices[t * 3 + 2]
    triangles.push(
      `      <triangle vertexIds="${i0} ${i1} ${i2}"/>`,
    )
  }
  return vertices.concat(triangles).join('\n')
}

/**
 * Export multiple top-level nodes as separate colored objects in a 3MF file.
 * One <object> per visible node, one <base> material per distinct color,
 * and a <build> item per object referencing its material.
 *
 * Units: millimeter. Core spec only (no extensions).
 */
export function export3MFColored(doc: Doc, ids?: string[]): Uint8Array {
  const parts = collectVisibleParts(doc, ids)
  if (parts.length === 0) {
    throw new Error('No visible parts to export')
  }

  // Deduplicate colors → materials.
  const colorMap = new Map<string, number>() // css → material index
  const materials: { name: string; color: string }[] = []
  for (const part of parts) {
    if (!colorMap.has(part.color)) {
      colorMap.set(part.color, materials.length)
      materials.push({ name: part.color, color: part.color })
    }
  }

  // Evaluate each part and build XML.
  const wasm = getWasm()
  const objectsXML: string[] = []
  const buildItems: string[] = []

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    const matIdx = colorMap.get(part.color)!

    const manifold = evaluateWorld(doc, part.id)
    const mesh = meshFromManifold(manifold)
    manifold.delete()

    if (mesh.positions.length === 0) continue

    const meshContent = buildMeshXML(mesh)
    objectsXML.push(
      `    <object id="${i}" type="model" name="${escapeXml(part.name)}" pid="mat${matIdx}" pindex="${matIdx}" buildId="${i}">`,
      '      <mesh>',
      meshContent,
      '      </mesh>',
      '    </object>',
    )

    buildItems.push(
      `    <item objectId="${i}" pid="mat${matIdx}" pindex="${matIdx}"/>`,
    )
  }

  const matXML = materials
    .map((m, idx) => `      <base name="mat${idx}" displaycolor="${cssTo3mfColor(m.color)}"/>`)
    .join('\n')

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<model unit="millimeter" xmlns="${NS_3MF}">`,
    '  <resources>',
    `    <basematerials pid="materials">`,
    matXML,
    '    </basematerials>',
    ...objectsXML,
    '  </resources>',
    '  <build>',
    ...buildItems,
    '  </build>',
    '</model>',
  ].join('\n')

  const zipEntries = [
    { name: '[Content_Types].xml', data: stringToBytes(CONTENT_TYPES_XML) },
    { name: '_rels/.rels', data: stringToBytes(RELS_XML) },
    { name: '3D/3dmodel.model', data: stringToBytes(xml) },
  ]
  return writeZip(zipEntries)
}

// ── 3MF import: ZIP (STORE + DEFLATE) reader + model XML parser ─────────────
// A 3MF is an OPC package (ZIP). Entries may be STORED (method 0) or DEFLATEd
// (method 8). DEFLATE payloads are decoded with the standard
// DecompressionStream('deflate-raw') API; node >= 18 and all modern browsers
// provide it. Only the XML part(s) are parsed; media/rels are skipped.

export interface Parsed3MFObj {
  /** Object name from <object name="..."> (may be empty). */
  name: string
  positions: number[] // flat xyz
  indices: number[] // triangle vertex ids
}

/**
 * Parse a 3MF ArrayBuffer into one mesh per <object> (in build order).
 * Vertices are indexed in object-local frame; the <build><item transform>
 * (3MF 4×4 row-major: [m0 m1 m2 tx, ...]) is applied so the returned meshes
 * sit where they appear in the package.
 */
export async function parse3MF(buf: ArrayBuffer): Promise<Parsed3MFObj[]> {
  const bytes = new Uint8Array(buf)
  const view = new DataView(buf)

  // ── Locate the End of Central Directory record (scan from the end). ──
  let eocd = -1
  const minEnd = Math.max(0, bytes.length - 65557) // 22 + max comment
  for (let i = bytes.length - 22; i >= minEnd; i--) {
    if (
      view.getUint32(i, true) === 0x06054b50
    ) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('Not a valid 3MF: ZIP end record not found')

  const cdCount = view.getUint16(eocd + 10, true)
  const cdOffset = view.getUint32(eocd + 16, true)

  // ── Walk the central directory to get entry names + local headers. ──
  const entries: Array<{ name: string; local: number }> = []
  let p = cdOffset
  for (let i = 0; i < cdCount; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) break
    const method = view.getUint16(p + 10, true)
    const cSize = view.getUint32(p + 20, true)
    const uSize = view.getUint32(p + 24, true)
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    const localOff = view.getUint32(p + 42, true)
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen))
    entries.push({ name, local: localOff })
    // Sanity-check method is one we understand.
    if (method !== 0 && method !== 8) {
      throw new Error(`3MF entry "${name}" uses unsupported ZIP method ${method}`)
    }
    p += 46 + nameLen + extraLen + commentLen
  }

  // ── Find the model XML part (default: 3D/3dmodel.model). ──
  const modelEntry =
    entries.find((e) => e.name === '3D/3dmodel.model') ??
    entries.find((e) => /\.model$/i.test(e.name))
  if (!modelEntry) throw new Error('3MF has no 3D model part')

  // Read its local header to get the data range.
  const lp = modelEntry.local
  const lMethod = view.getUint16(lp + 8, true)
  const lCSize = view.getUint32(lp + 18, true)
  const lNameLen = view.getUint16(lp + 26, true)
  const lExtraLen = view.getUint16(lp + 28, true)
  const dataStart = lp + 30 + lNameLen + lExtraLen
  const rawData = bytes.slice(dataStart, dataStart + lCSize)

  let xmlText: string
  if (lMethod === 0) {
    xmlText = new TextDecoder().decode(rawData)
  } else if (lMethod === 8) {
    if (typeof (globalThis as any).DecompressionStream === 'undefined') {
      throw new Error('DEFLATE 3MF requires DecompressionStream (not available here)')
    }
    const ds = new (globalThis as any).DecompressionStream('deflate-raw')
    const stream = new Blob([rawData]).stream().pipeThrough(ds)
    const decompressed = await new Response(stream).arrayBuffer()
    xmlText = new TextDecoder().decode(decompressed)
  } else {
    throw new Error(`3MF model entry uses unsupported ZIP method ${lMethod}`)
  }

  // ── Parse the XML (regex-based; 3MF parts are flat and well-formed). ──
  // Objects: <object id="N" ...> ... <mesh> <vertex x=".." y=".." z=".."/> <triangle vertexIds="a b c"/> ... </mesh> </object>
  // Build items: <item objectId="N" transform="12 numbers"/> in document order.
  const objRegex = /<object\s+([^>]*)>([\s\S]*?)<\/object>/g
  const vertexRegex = /<vertex\s+([^>]*?)\/>/g
  const triRegex = /<triangle\s+([^>]*?)\/>/g
  const itemRegex = /<item\s+([^>]*?)\/?>/g

  interface ObjData {
    id: string
    name: string
    positions: number[]
    indices: number[]
  }
  const objs: ObjData[] = []
  let m: RegExpExecArray | null
  while ((m = objRegex.exec(xmlText)) !== null) {
    const attrs = parseAttrs(m[1])
    const body = m[2]
    const positions: number[] = []
    const indices: number[] = []
    let v: RegExpExecArray | null
    while ((v = vertexRegex.exec(body)) !== null) {
      const va = parseAttrs(v[1])
      const x = parseFloat(va.x ?? '0')
      const y = parseFloat(va.y ?? '0')
      const z = parseFloat(va.z ?? '0')
      positions.push(x, y, z)
    }
    let t: RegExpExecArray | null
    while ((t = triRegex.exec(body)) !== null) {
      const ta = parseAttrs(t[1])
      const ids = (ta.vertexIds ?? '').split(/\s+/).filter((s) => s.length > 0).map(Number)
      if (ids.length === 3) indices.push(ids[0], ids[1], ids[2])
    }
    objs.push({ id: attrs.id ?? String(objs.length), name: attrs.name ?? '', positions, indices })
  }

  // Build order.
  const items: Array<{ objectId: string; transform: number[] | null }> = []
  while ((m = itemRegex.exec(xmlText)) !== null) {
    const attrs = parseAttrs(m[1])
    const transform = attrs.transform
      ? attrs.transform.split(/\s+/).map(Number).filter((n) => !Number.isNaN(n))
      : null
    items.push({ objectId: attrs.objectId ?? '', transform })
  }

  // Apply each build item's transform (4×4 row-major).
  const result: Parsed3MFObj[] = []
  for (const item of items) {
    const obj = objs.find((o) => o.id === item.objectId)
    if (!obj || obj.positions.length === 0) continue
    let positions = obj.positions
    if (item.transform && item.transform.length === 12) {
      const [m0, m1, m2, tx, m4, m5, m6, ty, m8, m9, m10, tz] = item.transform
      positions = []
      for (let i = 0; i < obj.positions.length; i += 3) {
        const x = obj.positions[i]
        const y = obj.positions[i + 1]
        const z = obj.positions[i + 2]
        positions.push(
          m0 * x + m1 * y + m2 * z + tx,
          m4 * x + m5 * y + m6 * z + ty,
          m8 * x + m9 * y + m10 * z + tz,
        )
      }
    }
    result.push({ name: obj.name, positions, indices: obj.indices })
  }

  // If the file has objects but no build items (rare), return them as-is.
  if (result.length === 0 && objs.length > 0) {
    for (const o of objs) {
      if (o.positions.length === 0) continue
      result.push({ name: o.name, positions: o.positions, indices: o.indices })
    }
  }

  return result
}

function parseAttrs(str: string): Record<string, string> {
  const out: Record<string, string> = {}
  let m: RegExpExecArray | null
  const re = /([a-zA-Z0-9:]+)\s*=\s*"([^"]*)"/g
  while ((m = re.exec(str)) !== null) {
    out[m[1]] = m[2]
  }
  return out
}
