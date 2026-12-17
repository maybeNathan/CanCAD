// CanCAD — Sketch mode: pure 2D profile logic for the active workplane.
//
// A sketch node follows the CanCAD shape convention (ARCHITECTURE.md): its
// local origin is the CENTER OF THE FOOTPRINT AT THE BOTTOM and the geometry
// fills `size` = [W, D, H]. Two consequences live here:
//   • finishing a sketch RECENTERS the profiles on their bbox centre, so the
//     node origin sits on the footprint centre (see recenterPrims / the tool's
//     finishPlacement) — rotating or mirroring then pivots on the right point;
//   • extrusion SCALES the profiles to the node's size (see
//     sketchPrimsToManifoldSized): H is the extrusion height, W/D stretch the
//     footprint. New sketches are stored centered with size == profile bbox,
//     so their scale is 1 and they render exactly as drawn; documents written
//     by the old version (profiles as-drawn, size == bbox) also scale by 1 and
//     keep their position, so they are unaffected.
//
// Extrusion goes through manifold-3d's CrossSection with the EvenOdd fill rule
// (the same path src/io/svg.ts uses), so a ring inside another ring becomes a
// hole automatically, even with mixed ring orientations.
import type { Vec3 } from '../model/types'

// ── Types ──────────────────────────────────────────────────────────────────

/** One workplane point: [x, y] in mm. */
export type Pt = [number, number]

/** An open polyline: the points the user clicked (>= 2). */
export interface PolylinePrim {
  type: 'polyline'
  points: Pt[]
}

/** A circle primitive: centre + radius in mm. */
export interface CirclePrim {
  type: 'circle'
  cx: number
  cy: number
  r: number
}

export type SketchPrim = PolylinePrim | CirclePrim

/**
 * A closed ring: >= 3 distinct points, last point != first point
 * (rings are stored implicitly closed).
 */
export type SketchRing = Pt[]

/** A normalised sketch profile: closed rings on the workplane. */
export interface SketchProfile {
  rings: SketchRing[]
}

/** Default facet count for circles (64-gon area error vs true circle: ~0.16%). */
export const CIRCLE_SEGMENTS = 64

/** Distances in mm below which two points count as the same point. */
export const CLOSE_EPS = 1e-6

// ── Ring construction ──────────────────────────────────────────────────────

/** Circle → polygon ring with `segments` vertices, CCW, starting at angle 0. */
export function circleRing(cx: number, cy: number, r: number, segments = CIRCLE_SEGMENTS): SketchRing {
  const ring: SketchRing = []
  const n = Math.max(3, Math.floor(segments))
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n
    ring.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
  }
  return ring
}

/** Axis-aligned rectangle ring from corner + size (mm), CCW from (x, y). */
export function rectRing(x: number, y: number, w: number, h: number): SketchRing {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ]
}

function dedupeRing(points: Pt[]): Pt[] {
  const out: Pt[] = []
  for (const p of points) {
    const prev = out[out.length - 1]
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > CLOSE_EPS) out.push(p)
  }
  // Wrap-around duplicate: if first ≈ last, drop the last point.
  if (out.length > 1) {
    const a = out[0]
    const b = out[out.length - 1]
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= CLOSE_EPS) out.pop()
  }
  return out
}

/**
 * Close an open polyline into a ring. Drops consecutive (and wrap-around)
 * duplicates, then connects last → first implicitly. Returns null when there
 * are fewer than 3 distinct points (a line or a point encloses no area).
 */
export function closeRing(points: Pt[]): SketchRing | null {
  const ring = dedupeRing(points)
  if (ring.length < 3) return null
  return ring
}

/** Normalise sketch primitives into closed rings (circles → 64-gons). */
export function primsToRings(prims: SketchPrim[]): SketchRing[] {
  const rings: SketchRing[] = []
  for (const prim of prims) {
    if (prim.type === 'circle') {
      if (prim.r > 0) rings.push(circleRing(prim.cx, prim.cy, prim.r))
    } else {
      const ring = closeRing(prim.points)
      if (ring) rings.push(ring)
    }
  }
  return rings
}

/** Convenience: primitives → normalised profile. */
export function profileFromPrims(prims: SketchPrim[]): SketchProfile {
  return { rings: primsToRings(prims) }
}

// ── Ring queries (pure, no wasm) ───────────────────────────────────────────

/** Ray-cast point-in-polygon. Points exactly on an edge are undefined-ish. */
export function pointInPolygon(pt: Pt, ring: SketchRing): boolean {
  let inside = false
  const n = ring.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    const intersect = yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi
    if (intersect) inside = !inside
  }
  return inside
}

/** Signed area (shoelace); positive = CCW. */
export function ringSignedArea(ring: SketchRing): number {
  let sum = 0
  const n = ring.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
  }
  return sum / 2
}

/** Absolute ring area (mm²). */
export function ringArea(ring: SketchRing): number {
  return Math.abs(ringSignedArea(ring))
}

/** Interior probe candidates for a ring: vertex → centroid midpoints (inside
 * the ring for convex-ish rings, pulled away from the boundary) plus the
 * centroid. Used by classifyRings to avoid bbox centres landing inside a hole. */
function ringProbes(ring: SketchRing): Pt[] {
  const c = centroid(ring)
  const out: Pt[] = ring.map(([x, y]) => [(x + c[0]) / 2, (y + c[1]) / 2] as Pt)
  out.push(c)
  return out
}

/** Area centroid of a ring (falls back to the bbox centre for degenerate rings). */
function centroid(ring: SketchRing): Pt {
  let cx = 0
  let cy = 0
  let a = 0
  const n = ring.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
    a += f
    cx += (ring[j][0] + ring[i][0]) * f
    cy += (ring[j][1] + ring[i][1]) * f
  }
  if (Math.abs(a) < 1e-12) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const [x, y] of ring) {
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
    return [(minX + maxX) / 2, (minY + maxY) / 2]
  }
  return [cx / (6 * a), cy / (6 * a)]
}

/**
 * Nesting depth of ring i: how many OTHER rings contain it. We sample several
 * interior probes and take the MINIMUM containment count among probes that are
 * inside ring i — a probe inside an inner hole would overcount, while the true
 * depth is the lowest count any interior point sees (an outer ring always has
 * some interior point free of nested children; a hole ring is contained by its
 * parent everywhere). Informational for the UI/tests — Extrude with EvenOdd
 * does the real work.
 */
export function classifyRings(rings: SketchRing[]): { ring: SketchRing; depth: number; isHole: boolean }[] {
  return rings.map((ring, i) => {
    let depth = Infinity
    for (const p of ringProbes(ring)) {
      if (!pointInPolygon(p, ring)) continue
      let c = 0
      for (let j = 0; j < rings.length; j++) {
        if (i !== j && pointInPolygon(p, rings[j])) c++
      }
      if (c < depth) depth = c
      if (depth === 0) break
    }
    if (depth === Infinity) depth = 0
    return { ring, depth, isHole: depth % 2 === 1 }
  })
}

// ── Extrusion (manifold-3d) ────────────────────────────────────────────────

/**
 * Extrude closed rings into a solid, sitting on z = 0 in the workplane frame.
 * Coordinates are used EXACTLY as drawn (mm; no scale, no recentering).
 * Holes: pass hole rings alongside outer rings — EvenOdd sorts them out.
 * Returns an empty manifold when there are no rings.
 */
export function sketchRingsToManifold(wasm: any, rings: SketchRing[], height: number): any {
  if (rings.length === 0) return wasm.Manifold.cube([0, 0, 0])
  const cs = new wasm.CrossSection(rings, 'EvenOdd')
  const extruded = cs.extrude(height)
  cs.delete()
  return extruded
}

/** Convenience: normalise primitives and extrude. */
export function sketchPrimsToManifold(wasm: any, prims: SketchPrim[], height: number): any {
  return sketchRingsToManifold(wasm, primsToRings(prims), height)
}

// ── Footprint: bbox, recentering, fitting to `size` ────────────────────────

/** Combined 2D bbox of primitives (circles use centre ± r); null when empty. */
export function primsBBox(prims: SketchPrim[]): { min: Pt; max: Pt } | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let any = false
  for (const prim of prims) {
    any = true
    if (prim.type === 'circle') {
      minX = Math.min(minX, prim.cx - prim.r)
      maxX = Math.max(maxX, prim.cx + prim.r)
      minY = Math.min(minY, prim.cy - prim.r)
      maxY = Math.max(maxY, prim.cy + prim.r)
    } else {
      for (const [x, y] of prim.points) {
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        minY = Math.min(minY, y)
        maxY = Math.max(maxY, y)
      }
    }
  }
  return any ? { min: [minX, minY], max: [maxX, maxY] } : null
}

/** Center of the primitives' bbox — the point the node origin must sit on. */
export function primsCenter(prims: SketchPrim[]): Pt | null {
  const bb = primsBBox(prims)
  return bb ? [(bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2] : null
}

/** Translate every primitive by (dx, dy) mm. Pure: returns new primitives. */
export function translatePrims(prims: SketchPrim[], dx: number, dy: number): SketchPrim[] {
  return prims.map((prim): SketchPrim =>
    prim.type === 'circle'
      ? { type: 'circle', cx: prim.cx + dx, cy: prim.cy + dy, r: prim.r }
      : { type: 'polyline', points: prim.points.map((p): Pt => [p[0] + dx, p[1] + dy]) },
  )
}

/** Recenter primitives on their bbox center: the footprint center lands on
 *  (0, 0), which is where the node's local origin belongs. Returns the moved
 *  primitives plus the center that was subtracted (drawing-frame mm), or null
 *  for an empty list. */
export function recenterPrims(prims: SketchPrim[]): { prims: SketchPrim[]; center: Pt } | null {
  const c = primsCenter(prims)
  if (!c) return null
  return { prims: translatePrims(prims, -c[0], -c[1]), center: c }
}

/**
 * Scale primitives about `center` by (sx, sy). Pure: returns new primitives.
 * A circle stretched non-uniformly becomes a polygon (the extruded ring is an
 * ellipse, which a circle primitive cannot describe), so the overlay shows
 * exactly what the node renders. Uniform scaling (the common case — a fresh
 * sketch has size == its profile bbox, so sx = sy = 1) keeps the circle.
 */
export function scalePrims(prims: SketchPrim[], sx: number, sy: number, center: Pt): SketchPrim[] {
  if (sx === 1 && sy === 1) return prims
  const at = ([x, y]: Pt): Pt => [center[0] + (x - center[0]) * sx, center[1] + (y - center[1]) * sy]
  return prims.map((prim): SketchPrim => {
    if (prim.type === 'polyline') return { type: 'polyline', points: prim.points.map((p): Pt => at(p)) }
    const c = at([prim.cx, prim.cy])
    if (sx === sy) return { type: 'circle', cx: c[0], cy: c[1], r: prim.r * sx }
    return { type: 'polyline', points: circleRing(prim.cx, prim.cy, prim.r).map((p): Pt => at(p)) }
  })
}

/** Extrusion height of a sketch node: size[2] when it is set and positive,
 *  otherwise the legacy SketchSpec.height (documents written before H drove
 *  the extrusion, and hand-written docs without a size). */
export function sketchExtrudeHeight(size: Vec3 | undefined, fallback: number): number {
  if (size && size[2] > 0) return size[2]
  return fallback > 0 ? fallback : 0
}

/** Factors that map a profile bbox onto the node's W/D (1 when either extent
 *  is unknown or degenerate — never divide by zero). */
export function sketchFitScale(prims: SketchPrim[], size: Vec3 | undefined): { sx: number; sy: number } {
  const bb = primsBBox(prims)
  let sx = 1
  let sy = 1
  if (!bb || !size) return { sx, sy }
  const w = bb.max[0] - bb.min[0]
  const d = bb.max[1] - bb.min[1]
  if (size[0] > 0 && w > 1e-9) sx = size[0] / w
  if (size[1] > 0 && d > 1e-9) sy = size[1] / d
  return { sx, sy }
}

/**
 * The sketch node's solid: extrude the profiles to `size[2]` mm (fallback:
 * `height`) and scale X/Y by size[0]/profileWidth and size[1]/profileDepth
 * ABOUT THE PROFILE BBOX CENTER, so the geometry fills the node's footprint
 * like every other shape (base at z = 0, centered in X/Y). Skipped entirely —
 * exact as-drawn geometry — when the scale is 1, which is the case for every
 * sketch the tool has just finished and for old documents (size == bbox).
 */
export function sketchPrimsToManifoldSized(wasm: any, prims: SketchPrim[], height: number, size?: Vec3): any {
  const rings = primsToRings(prims)
  const h = sketchExtrudeHeight(size, height)
  if (rings.length === 0 || !(h > 0)) return wasm.Manifold.cube([0, 0, 0])
  const { sx, sy } = sketchFitScale(prims, size)
  const cs = new wasm.CrossSection(rings, 'EvenOdd')
  let solid = cs.extrude(h)
  cs.delete()
  if (sx === 1 && sy === 1) return solid
  const bb = primsBBox(prims)
  if (!bb) return solid
  const cx = (bb.min[0] + bb.max[0]) / 2
  const cy = (bb.min[1] + bb.max[1]) / 2
  const moved = solid.translate([-cx, -cy, 0])
  const scaled = moved.scale([sx, sy, 1])
  moved.delete()
  const result = scaled.translate([cx, cy, 0])
  scaled.delete()
  return result
}