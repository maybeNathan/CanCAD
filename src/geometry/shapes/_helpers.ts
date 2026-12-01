// Shared pure helpers for shape builders (not a shape file — no ShapeDef here).
import type { Vec3 } from '../../model/types'

export type Point2 = [number, number]

// Regular n-gon centered at origin, first vertex at angle `offset` (radians),
// radius r. Vertices in CCW order.
export function regularPolygon(n: number, r: number, offset = 0): Point2[] {
  const pts: Point2[] = []
  for (let i = 0; i < n; i++) {
    const a = offset + (2 * Math.PI * i) / n
    pts.push([r * Math.cos(a), r * Math.sin(a)])
  }
  return pts
}

// Star polygon with `points` spikes, outer radius 1, inner radius `innerRatio`.
// First vertex is the top spike (90°).
export function starPolygon(points: number, innerRatio: number): Point2[] {
  const pts: Point2[] = []
  const total = points * 2
  for (let i = 0; i < total; i++) {
    const a = Math.PI / 2 + (Math.PI * i) / points
    const r = i % 2 === 0 ? 1 : innerRatio
    pts.push([r * Math.cos(a), r * Math.sin(a)])
  }
  return pts
}

// Heart outline from the classic parametric curve, ~64 points, centered at origin.
export function heartPoints(n = 64): Point2[] {
  const pts: Point2[] = []
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n
    const x = 16 * Math.pow(Math.sin(t), 3)
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)
    pts.push([x, y])
  }
  return pts
}

// Center a 2D point list on the origin (subtract its bbox center).
export function center2(pts: Point2[]): Point2[] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const [x, y] of pts) {
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  return pts.map(([x, y]) => [x - cx, y - cy])
}

// Bounding box of a 2D point list.
export function bounds2(pts: Point2[]): { min: Point2; max: Point2 } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const [x, y] of pts) {
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  return { min: [minX, minY], max: [maxX, maxY] }
}

// Read a number/int param, falling back to the spec default.
export function num(params: Record<string, any>, key: string, def: number): number {
  const v = params?.[key]
  return typeof v === 'number' && isFinite(v) ? v : def
}

// Non-negative integer with a floor.
export function int(params: Record<string, any>, key: string, def: number, min = 1): number {
  const v = num(params, key, def)
  return Math.max(min, Math.round(v))
}

// Clamp a value to [lo, hi].
export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

// Signed area (shoelace). Positive = counter-clockwise.
export function signedArea(pts: Point2[]): number {
  let a = 0
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i]
    const [x2, y2] = pts[(i + 1) % pts.length]
    a += x1 * y2 - x2 * y1
  }
  return a / 2
}

// Ensure a contour is counter-clockwise (manifold-3d Positive fill rule).
export function ensureCCW(pts: Point2[]): Point2[] {
  return signedArea(pts) < 0 ? pts.slice().reverse() : pts
}

// Build a CrossSection from one polygon contour (points as [x,y] pairs).
// Reverses clockwise input so the default Positive fill rule keeps it.
export function contour(wasm: any, pts: Point2[]): any {
  return new wasm.CrossSection([ensureCCW(pts)])
}

// Apply fitToSize + applyMirror — the standard finish for every builder.
export function finish(m: any, size: Vec3, params: Record<string, any>, fit: any, mirror: any): any {
  return mirror(fit(m, size), params)
}
