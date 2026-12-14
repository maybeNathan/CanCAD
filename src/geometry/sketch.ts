// CanCAD — Sketch mode: pure 2D profile logic for the active workplane.
//
// A sketch stores its profiles as primitives (polylines + circles) in
// workplane-LOCAL 2D coordinates in millimetres, exactly as drawn. We never
// scale or recenter sketch geometry (unlike SVG import, which rescales to a
// target width): keeping coordinates as-drawn makes re-editing stable — the
// rings you get back from a saved document are the rings you drew.
//
// Finishing a sketch normalises primitives into closed rings; extrusion then
// goes through manifold-3d's CrossSection with the EvenOdd fill rule (the
// same path src/io/svg.ts uses), so a ring inside another ring becomes a
// hole automatically, even with mixed ring orientations.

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