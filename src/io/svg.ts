// BoolForge — SVG import: parse SVG paths → 2D contours → extruded mesh asset.
//
// Architecture: the geometry extraction is a pure function
// `svgShapesToContours` that operates on THREE.Shape objects, making it
// testable in node without DOMParser / SVGLoader.  The browser wrapper
// calls SVGLoader.parse and feeds the result through the pure function.

import * as THREE from 'three'
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js'
import type { MeshAsset } from '../model/types'

// ── Pure geometry: shapes → contours ────────────────────────────────────────

/**
 * A ring of 2D points: [[x, y], ...].
 */
type Ring = number[][]

/**
 * A polygon = outer ring + optional hole rings.
 */
type Polygon = Ring[]

/**
 * A collection of polygons (one per SVG filled shape).
 */
type Polygons = Polygon[]

/**
 * Convert an array of THREE.Shape objects into 2D polygons.
 * Each polygon has an outer ring and optional hole rings.
 * SVG Y points down → flip y (y → −y) so that the result matches
 * BoolForge's Z-up convention.
 *
 * Strokes-only paths (no fill) are skipped.
 * Contours with fewer than 3 points are dropped.
 */
export function svgShapesToContours(shapes: THREE.Shape[]): Polygons {
  const polygons: Polygons = []

  for (const shape of shapes) {
    const extracted = shape.extractPoints(12)
    const outer = extracted.shape
    if (outer.length < 3) continue

    const polygon: Polygon = [outer.map((v: THREE.Vector2) => [v.x, -v.y])]

    for (const hole of extracted.holes) {
      if (hole.length >= 3) {
        polygon.push(hole.map((v: THREE.Vector2) => [v.x, -v.y]))
      }
    }

    polygons.push(polygon)
  }

  return polygons
}

// ── Contours → MeshAsset ────────────────────────────────────────────────────

/**
 * Build a MeshAsset from 2D polygons.
 * - Scales the 2D bbox so its width equals `targetWidthMm` (keeps aspect).
 * - Extrudes to `heightMm`.
 * - Recenters: x/y centered, min z = 0.
 */
export function contoursToMeshAsset(
  wasm: any,
  polygons: Polygons,
  heightMm = 5,
  targetWidthMm = 50,
): MeshAsset {
  if (polygons.length === 0) {
    throw new Error('SVG contains no filled shapes')
  }

  // Compute 2D bbox to determine scale.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (const [x, y] of ring) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }

  const bboxW = maxX - minX || 1
  const bboxH = maxY - minY || 1
  const scale = targetWidthMm / bboxW

  // Build CrossSection polygons, applying scale and centering.
  // Each polygon's outer ring is at index 0, holes follow.
  const csPolygons: Polygons = polygons.map((polygon) =>
    polygon.map((ring) =>
      ring.map(([x, y]) => [(x - minX) * scale, (y - minY) * scale]),
    ),
  )

  // Create CrossSection with EvenOdd fill rule.
  // CrossSection takes a flat list of rings (outer + holes); EvenOdd sorts out which are holes.
  const cs = new wasm.CrossSection(csPolygons.flat(1), 'EvenOdd')
  const extruded = cs.extrude(heightMm)
  cs.delete()

  // Extract mesh data.
  const mesh = extruded.getMesh()
  const numProp = mesh.numProp
  const vertCount = mesh.numVert
  const positions: number[] = []
  for (let i = 0; i < vertCount; i++) {
    const o = i * numProp
    positions.push(mesh.vertProperties[o])
    positions.push(mesh.vertProperties[o + 1])
    positions.push(mesh.vertProperties[o + 2])
  }
  const indices: number[] = Array.from(mesh.triVerts)
  extruded.delete()

  // Recenter: x/y centered, min z = 0.
  let pMinX = Infinity, pMinY = Infinity, pMinZ = Infinity
  let pMaxX = -Infinity, pMaxY = -Infinity, pMaxZ = -Infinity
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2]
    if (x < pMinX) pMinX = x; if (x > pMaxX) pMaxX = x
    if (y < pMinY) pMinY = y; if (y > pMaxY) pMaxY = y
    if (z < pMinZ) pMinZ = z; if (z > pMaxZ) pMaxZ = z
  }
  const cx = (pMinX + pMaxX) / 2
  const cy = (pMinY + pMaxY) / 2
  for (let i = 0; i < positions.length; i += 3) {
    positions[i]     -= cx
    positions[i + 1] -= cy
    positions[i + 2] -= pMinZ
  }

  return { name: 'svg-import', positions, indices }
}

// ── Browser wrapper: SVG text → contours ────────────────────────────────────

/**
 * Parse SVG text into contours using SVGLoader.
 * Works in the browser where DOMParser is available.
 */
export function parseSVGToContours(svgText: string): Polygons {
  // SVGLoader is imported statically (works in both the browser ESM bundle and
  // node/vitest, where `three` is resolvable).
  const loader = new SVGLoader()
  const data = loader.parse(svgText)

  // `parse()` returns raw paths; convert each to THREE.Shape objects via
  // createShapes (the async load() does this internally, parse() does not).
  const shapes: THREE.Shape[] = []
  for (const path of data.paths) {
    if (path.subPaths.length === 0) continue
    shapes.push(...SVGLoader.createShapes(path))
  }
  return svgShapesToContours(shapes)
}

// ── Full pipeline: SVG → doc with mesh shape ────────────────────────────────

/**
 * Import SVG text as a ShapeNode in the document.
 * Returns { doc, id } — a new doc with the imported shape.
 */
export async function importSVGAsShape(
  doc: any,
  name: string,
  svgText: string,
  wasm: any,
): Promise<{ doc: any; id: string }> {
  const { importMeshAsShape } = await import('./project.ts')

  const polygons = parseSVGToContours(svgText)
  const asset = contoursToMeshAsset(wasm, polygons)

  return importMeshAsShape(doc, name, { positions: asset.positions, indices: asset.indices })
}
