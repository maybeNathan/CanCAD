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

  // Build <triangle> elements.
  const triangles: string[] = []
  for (let t = 0; t < triCount; t++) {
    const i0 = mesh.indices[t * 3]
    const i1 = mesh.indices[t * 3 + 1]
    const i2 = mesh.indices[t * 3 + 2]
    triangles.push(
      `    <triangle vertexIds="${i0} ${i1} ${i2}"/>`,
    )
  }

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<model unit="millimeter" xmlns="${NS_3MF}">`,
    '  <resources>',
    `    <object id="0" type="model" name="${escapeXml(name)}" buildId="0">`,
    '      <mesh>',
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
  const triangles: string[] = []
  for (let t = 0; t < triCount; t++) {
    const i0 = mesh.indices[t * 3]
    const i1 = mesh.indices[t * 3 + 1]
    const i2 = mesh.indices[t * 3 + 2]
    triangles.push(
      `      <triangle vertexIds="${i0} ${i1} ${i2}"/>`,
    )
  }
  return triangles.join('\n')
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
