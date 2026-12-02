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
  '  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>',
  '</Types>',
].join('\n')

const RELS_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
  '  <Relationship Id="rel0" Target="/3D/3dmodel.model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>',
  '</Relationships>',
].join('\n')

/** 3MF core spec: <mesh><vertices><vertex x y z/>…</vertices><triangles><triangle v1 v2 v3/>…</triangles></mesh> */
function buildMeshXML(mesh: TriMesh): string {
  const out: string[] = ['      <mesh>', '        <vertices>']
  const p = mesh.positions
  for (let i = 0; i < p.length; i += 3) out.push(`          <vertex x="${num(p[i])}" y="${num(p[i + 1])}" z="${num(p[i + 2])}"/>`)
  out.push('        </vertices>', '        <triangles>')
  const t = mesh.indices
  for (let i = 0; i < t.length; i += 3) out.push(`          <triangle v1="${t[i]}" v2="${t[i + 1]}" v3="${t[i + 2]}"/>`)
  out.push('        </triangles>', '      </mesh>')
  return out.join('\n')
}

function num(n: number): string {
  // 6 decimals (sub-micron) keeps files small; strip trailing zeros
  return Number.isFinite(n) ? String(Math.round(n * 1e6) / 1e6) : '0'
}

/** Single mesh → 3D/3dmodel.model (object id 1, one build item). */
function build3MFModel(mesh: TriMesh, name: string): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<model unit="millimeter" xml:lang="en-US" xmlns="${NS_3MF}">`,
    '  <resources>',
    `    <object id="1" type="model" name="${escapeXml(name)}">`,
    buildMeshXML(mesh),
    '    </object>',
    '  </resources>',
    '  <build>',
    '    <item objectid="1"/>',
    '  </build>',
    '</model>',
  ].join('\n')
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

    const objId = i + 2 // id 1 is the basematerials group
    objectsXML.push(
      `    <object id="${objId}" type="model" name="${escapeXml(part.name)}" pid="1" pindex="${matIdx}">`,
      buildMeshXML(mesh),
      '    </object>',
    )
    buildItems.push(`    <item objectid="${objId}"/>`)
  }

  const matXML = materials
    .map((m) => `      <base name="${escapeXml(m.name)}" displaycolor="${cssTo3mfColor(m.color)}"/>`)
    .join('\n')

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<model unit="millimeter" xml:lang="en-US" xmlns="${NS_3MF}">`,
    '  <resources>',
    '    <basematerials id="1">',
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

  const readEntry = async (lp: number): Promise<string> => {
    const lMethod = view.getUint16(lp + 8, true)
    const lCSize = view.getUint32(lp + 18, true)
    const lNameLen = view.getUint16(lp + 26, true)
    const lExtraLen = view.getUint16(lp + 28, true)
    const dataStart = lp + 30 + lNameLen + lExtraLen
    const rawData = bytes.slice(dataStart, dataStart + lCSize)
    if (lMethod === 0) return new TextDecoder().decode(rawData)
    if (typeof (globalThis as any).DecompressionStream === 'undefined') {
      throw new Error('DEFLATE 3MF requires DecompressionStream (not available here)')
    }
    const ds = new (globalThis as any).DecompressionStream('deflate-raw')
    const stream = new Blob([rawData]).stream().pipeThrough(ds)
    return new TextDecoder().decode(await new Response(stream).arrayBuffer())
  }

  // Every *.model part (slicers such as PrusaSlicer/Bambu put meshes in 3D/Objects/*.model and
  // reference them from the root model via <component p:path="…">).
  const modelEntries = entries.filter((e) => /\.model$/i.test(e.name))
  if (modelEntries.length === 0) throw new Error('3MF has no 3D model part')
  const rootName = modelEntries.find((e) => e.name.toLowerCase() === '3d/3dmodel.model')?.name ?? modelEntries[0].name
  const parts = new Map<string, Map<string, ObjData>>() // "/3D/x.model" → id → object
  let rootXml = ''
  for (const e of modelEntries) {
    const xml = await readEntry(e.local)
    const key = '/' + e.name.replace(/^\/+/, '')
    parts.set(key.toLowerCase(), parseObjects(xml))
    if (e.name === rootName) rootXml = xml
  }
  const rootKey = ('/' + rootName.replace(/^\/+/, '')).toLowerCase()

  // Flatten an object (mesh and/or components) into world-ish triangles under transform M.
  const flatten = (partKey: string, id: string, M: number[], depth: number, outP: number[], outI: number[]) => {
    if (depth > 16) return
    const obj = parts.get(partKey)?.get(id)
    if (!obj) return
    if (obj.positions.length) {
      const base = outP.length / 3
      const tp = applyTransform(obj.positions, M)
      for (let i = 0; i < tp.length; i++) outP.push(tp[i])
      for (const ix of obj.indices) outI.push(ix + base)
    }
    for (const c of obj.components) {
      const ck = c.path ? c.path.toLowerCase() : partKey
      flatten(ck, c.objectId, mulTransform(c.transform, M), depth + 1, outP, outI)
    }
  }

  const result: Parsed3MFObj[] = []
  const itemRegex = /<item\s+([^>]*?)\/?>/g
  let m: RegExpExecArray | null
  while ((m = itemRegex.exec(rootXml)) !== null) {
    const attrs = parseAttrs(m[1])
    const id = attrs.objectid ?? attrs.objectId ?? ''
    const positions: number[] = []
    const indices: number[] = []
    flatten(rootKey, id, parseTransform(attrs.transform), 0, positions, indices)
    if (positions.length === 0) continue
    result.push({ name: parts.get(rootKey)?.get(id)?.name ?? '', positions, indices })
  }
  // No build items (rare): return root objects as-is.
  if (result.length === 0) {
    for (const [id, o] of parts.get(rootKey) ?? []) {
      const positions: number[] = []
      const indices: number[] = []
      flatten(rootKey, id, IDENTITY, 0, positions, indices)
      if (positions.length) result.push({ name: o.name, positions, indices })
    }
  }
  return result
}

interface ObjData {
  name: string
  positions: number[]
  indices: number[]
  components: Array<{ objectId: string; path: string | null; transform: number[] }>
}

function parseObjects(xml: string): Map<string, ObjData> {
  const objs = new Map<string, ObjData>()
  const objRegex = /<object\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/object>)/g
  const vertexRegex = /<vertex\s+([^>]*?)\/>/g
  const triRegex = /<triangle\s+([^>]*?)\/>/g
  const compRegex = /<component\s+([^>]*?)\/>/g
  let m: RegExpExecArray | null
  while ((m = objRegex.exec(xml)) !== null) {
    const attrs = parseAttrs(m[1])
    const body = m[2] ?? ''
    const positions: number[] = []
    const indices: number[] = []
    let v: RegExpExecArray | null
    vertexRegex.lastIndex = 0
    while ((v = vertexRegex.exec(body)) !== null) {
      const va = parseAttrs(v[1])
      positions.push(parseFloat(va.x ?? '0'), parseFloat(va.y ?? '0'), parseFloat(va.z ?? '0'))
    }
    triRegex.lastIndex = 0
    while ((v = triRegex.exec(body)) !== null) {
      const ta = parseAttrs(v[1])
      // spec: v1 v2 v3; older BoolForge builds wrote vertexIds="a b c"
      const ids = ta.v1 !== undefined ? [ta.v1, ta.v2, ta.v3].map(Number) : (ta.vertexIds ?? '').split(/\s+/).filter(Boolean).map(Number)
      if (ids.length === 3 && ids.every((n) => Number.isInteger(n))) indices.push(ids[0], ids[1], ids[2])
    }
    const components: ObjData['components'] = []
    compRegex.lastIndex = 0
    while ((v = compRegex.exec(body)) !== null) {
      const ca = parseAttrs(v[1])
      const path = ca['p:path'] ?? Object.entries(ca).find(([k]) => k.endsWith(':path'))?.[1] ?? null
      components.push({ objectId: ca.objectid ?? '', path, transform: parseTransform(ca.transform) })
    }
    objs.set(attrs.id ?? String(objs.size), { name: attrs.name ?? '', positions, indices, components })
  }
  return objs
}

// 3MF transforms are 12 numbers "m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32" applied to ROW
// vectors: [x y z 1] · M  →  x' = m00·x + m10·y + m20·z + m30 (translation = last three numbers).
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
function parseTransform(t: string | undefined): number[] {
  if (!t) return IDENTITY
  const n = t.trim().split(/\s+/).map(Number)
  return n.length === 12 && n.every((x) => Number.isFinite(x)) ? n : IDENTITY
}
function applyTransform(p: number[], M: number[]): number[] {
  if (M === IDENTITY) return p
  const out = new Array<number>(p.length)
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2]
    out[i] = M[0] * x + M[3] * y + M[6] * z + M[9]
    out[i + 1] = M[1] * x + M[4] * y + M[7] * z + M[10]
    out[i + 2] = M[2] * x + M[5] * y + M[8] * z + M[11]
  }
  return out
}
/** First apply A, then B (row-vector convention: A·B). */
function mulTransform(A: number[], B: number[]): number[] {
  if (A === IDENTITY) return B
  if (B === IDENTITY) return A
  const r = (i: number, j: number) => A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]
  return [
    r(0, 0), r(0, 1), r(0, 2),
    r(1, 0), r(1, 1), r(1, 2),
    r(2, 0), r(2, 1), r(2, 2),
    A[9] * B[0] + A[10] * B[3] + A[11] * B[6] + B[9],
    A[9] * B[1] + A[10] * B[4] + A[11] * B[7] + B[10],
    A[9] * B[2] + A[10] * B[5] + A[11] * B[8] + B[11],
  ]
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
