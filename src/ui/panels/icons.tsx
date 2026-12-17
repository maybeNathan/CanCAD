// CanCAD — shape library icons, drawn from small 3D models of each shape.
// Each icon is a list of 3D polygons (normalised units, Z up) projected with the same
// isometric view as the viewport's Home camera (looking from −X −Y, above), back faces
// culled, painter-sorted and flat-shaded, then fitted into a 56×56 SVG. Drawing them from
// geometry keeps each icon faithful to what the shape actually builds (orientation included).

import type { ShapeKind } from '../../model/types'

type V3 = [number, number, number]
type Face = { pts: V3[]; holes?: V3[][]; smooth?: boolean } // smooth: facet of a curved surface (no edge line)

// ---------- projection + shading ----------

function norm(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}
const VIEW: V3 = norm([-1, -1, 1.15]) // towards the viewer
const LIGHT: V3 = norm([-0.5, -0.2, 1]) // top brightest, −X side lighter than −Y side
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const sum = (pts: V3[]): V3 => pts.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]] as V3, [0, 0, 0] as V3)

/** Newell normal (robust for many-sided polygons). */
function normal(pts: V3[]): V3 {
  let n: V3 = [0, 0, 0]
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length]
    n = [n[0] + (a[1] - b[1]) * (a[2] + b[2]), n[1] + (a[2] - b[2]) * (a[0] + b[0]), n[2] + (a[0] - b[0]) * (a[1] + b[1])]
  }
  return norm(n)
}

// screen x to the right, y up (flipped when emitting SVG)
const project = (p: V3): [number, number] => [(p[0] - p[1]) * 0.866, (p[0] + p[1]) * 0.5 + p[2]]

function shade(hex: string, amount: number): string {
  const h = hex.replace('#', '')
  const c = [0, 2, 4].map((i) => Math.max(0, Math.min(255, parseInt(h.slice(i, i + 2), 16) + amount)))
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

function renderFaces(faces: Face[], color: string): React.ReactNode {
  const vis = faces
    .map((f) => ({ f, n: normal(f.pts) }))
    .filter(({ n }) => dot(n, VIEW) > 1e-6)
    .map(({ f, n }) => ({
      f,
      depth: dot(sum(f.pts), VIEW) / f.pts.length,
      amount: Math.round(-75 * (1 - Math.max(0, dot(n, LIGHT))) + 8),
    }))
    .sort((a, b) => a.depth - b.depth)

  // fit every projected point into a 6..50 box
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const { f } of vis) {
    for (const p of [...f.pts, ...(f.holes ?? []).flat()]) {
      const [x, y] = project(p)
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
  }
  const s = 44 / Math.max(x1 - x0, y1 - y0, 1e-9)
  const ox = 28 - ((x0 + x1) / 2) * s, oy = 28 + ((y0 + y1) / 2) * s
  const pt = (p: V3) => {
    const [x, y] = project(p)
    return `${(ox + x * s).toFixed(2)},${(oy - y * s).toFixed(2)}`
  }
  const ring = (r: V3[]) => `M${r.map(pt).join('L')}Z`

  return vis.map(({ f, amount }, i) => (
    <path key={i} d={ring(f.pts) + (f.holes ?? []).map(ring).join('')} fill={shade(color, amount)} fillRule="evenodd"
      stroke={shade(color, f.smooth ? amount : amount - 18)} strokeWidth={f.smooth ? 1 : 0.6} strokeLinejoin="round" />
  ))
}

// ---------- geometry builders (Z up, footprint ≈ [-1,1]²) ----------

type P2 = [number, number]
const circle = (n: number, r = 1, phase = 0): P2[] =>
  Array.from({ length: n }, (_, i) => [r * Math.cos(phase + (2 * Math.PI * i) / n), r * Math.sin(phase + (2 * Math.PI * i) / n)] as P2)

/** Prism of a CCW 2D profile (in XY) from z0 to z1, with optional CW holes. */
function prism(outline: P2[], z0: number, z1: number, holes: P2[][] = []): Face[] {
  const at = (p: P2, z: number): V3 => [p[0], p[1], z]
  const faces: Face[] = []
  for (const ring of [outline, ...holes]) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length]
      faces.push({ pts: [at(a, z0), at(b, z0), at(b, z1), at(a, z1)], smooth: ring.length > 12 })
    }
  }
  faces.push({ pts: outline.map((p) => at(p, z1)), holes: holes.map((h) => h.map((p) => at(p, z1))) })
  return faces
}

/** Surface of revolution about Z from a (radius, z) profile running bottom → top. */
function revolve(profile: P2[], n = 28, closeBottom = true, closeTop = true): Face[] {
  const faces: Face[] = []
  const ring = (r: number, z: number): V3[] => circle(n, r).map(([x, y]) => [x, y, z])
  for (let k = 0; k + 1 < profile.length; k++) {
    const [r0, z0] = profile[k], [r1, z1] = profile[k + 1]
    const A = ring(r0, z0), B = ring(r1, z1)
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      faces.push({ pts: r0 < 1e-9 ? [A[i], B[j], B[i]] : r1 < 1e-9 ? [A[i], A[j], B[i]] : [A[i], A[j], B[j], B[i]], smooth: n > 8 })
    }
  }
  const [rb, zb] = profile[0], [rt, zt] = profile[profile.length - 1]
  if (closeBottom && rb > 1e-9) faces.push({ pts: ring(rb, zb).reverse() })
  if (closeTop && rt > 1e-9) faces.push({ pts: ring(rt, zt) })
  return faces
}

/** Unit sphere (centred at z=0) between heights z0 and z1. */
function sphereFaces(z0: number, z1: number, n = 24): Face[] {
  const a0 = Math.asin(z0), a1 = Math.asin(z1)
  const prof: P2[] = []
  for (let i = 0; i <= 10; i++) {
    const a = a0 + ((a1 - a0) * i) / 10
    prof.push([Math.max(0, Math.cos(a)), Math.sin(a)])
  }
  return revolve(prof, n)
}

function torusFaces(R = 0.72, r = 0.28, n = 30, m = 14): Face[] {
  const P = (u: number, v: number): V3 => {
    const rr = R + r * Math.cos(v)
    return [rr * Math.cos(u), rr * Math.sin(u), r + r * Math.sin(v)]
  }
  const faces: Face[] = []
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      const u0 = (2 * Math.PI * i) / n, u1 = (2 * Math.PI * (i + 1)) / n
      const v0 = (2 * Math.PI * j) / m, v1 = (2 * Math.PI * (j + 1)) / m
      faces.push({ pts: [P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)], smooth: true })
    }
  }
  return faces
}

/** A round wire wound as a helix around Z. */
function helixTube(turns: number, R: number, r: number, z0: number, z1: number, n = 80, m = 8): Face[] {
  const P = (t: number, v: number): V3 => {
    const a = 2 * Math.PI * turns * t
    const rr = R + r * Math.cos(v)
    return [rr * Math.cos(a), rr * Math.sin(a), z0 + (z1 - z0) * t + r * Math.sin(v)]
  }
  const faces: Face[] = []
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      const t0 = i / n, t1 = (i + 1) / n, v0 = (2 * Math.PI * j) / m, v1 = (2 * Math.PI * (j + 1)) / m
      faces.push({ pts: [P(t0, v0), P(t1, v0), P(t1, v1), P(t0, v1)], smooth: true })
    }
  }
  return faces
}

/** Prism of a CCW profile drawn in XZ (seen from −Y), extruded along Y over [-1, 1]. */
function xzPrism(profile: P2[]): Face[] {
  const front = profile.map(([x, z]): V3 => [x, -1, z])
  const back = profile.map(([x, z]): V3 => [x, 1, z])
  const faces: Face[] = [{ pts: front }, { pts: [...back].reverse() }]
  for (let i = 0; i < profile.length; i++) {
    const j = (i + 1) % profile.length
    faces.push({ pts: [front[j], front[i], back[i], back[j]], smooth: profile.length > 8 })
  }
  return faces
}

function starProfile(points: number, inner: number): P2[] {
  return Array.from({ length: points * 2 }, (_, i) => {
    const r = i % 2 === 0 ? 1 : inner
    const a = Math.PI / 2 + (Math.PI * i) / points
    return [r * Math.cos(a), r * Math.sin(a)] as P2
  })
}

function heartProfile(): P2[] {
  const pts: P2[] = []
  for (let i = 0; i < 48; i++) {
    const t = (2 * Math.PI * i) / 48
    const x = 16 * Math.sin(t) ** 3
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)
    pts.push([x / 17, y / 17 + 0.15])
  }
  return pts.reverse() // the parametric curve runs clockwise
}

function gearProfile(teeth = 12): P2[] {
  const pts: P2[] = []
  const s = (2 * Math.PI) / teeth
  for (let i = 0; i < teeth; i++) {
    for (const [f, r] of [[0, 0.78], [0.18, 1], [0.5, 1], [0.68, 0.78]] as const) {
      pts.push([r * Math.cos(s * (i + f)), r * Math.sin(s * (i + f))])
    }
  }
  return pts
}

function icosahedronFaces(): Face[] {
  const p = (1 + Math.sqrt(5)) / 2
  const v: V3[] = [[0, 1, p], [0, 1, -p], [0, -1, p], [0, -1, -p], [1, p, 0], [1, -p, 0], [-1, p, 0], [-1, -p, 0], [p, 0, 1], [p, 0, -1], [-p, 0, 1], [-p, 0, -1]]
  const edge = (i: number, j: number) => Math.abs(Math.hypot(...sub(v[i], v[j])) - 2) < 1e-6
  const faces: Face[] = []
  for (let a = 0; a < 12; a++) {
    for (let b = a + 1; b < 12; b++) {
      for (let c = b + 1; c < 12; c++) {
        if (!edge(a, b) || !edge(b, c) || !edge(a, c)) continue
        let tri: V3[] = [v[a], v[b], v[c]]
        if (dot(cross(sub(tri[1], tri[0]), sub(tri[2], tri[0])), sum(tri)) < 0) tri = [tri[0], tri[2], tri[1]]
        faces.push({ pts: tri })
      }
    }
  }
  return faces
}

const square: P2[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
const hole = (n: number, r: number): P2[] => circle(n, r).reverse()

const MODELS: Partial<Record<ShapeKind, () => Face[]>> = {
  box: () => prism(square, 0, 1.25),
  cylinder: () => prism(circle(32), 0, 1.3),
  sphere: () => sphereFaces(-1, 1),
  cone: () => revolve([[1, 0], [0, 1.9]], 32),
  torus: () => torusFaces(),
  wedge: () => xzPrism([[-1, 0], [1, 0], [-1, 1.3]]), // tall at −X, slope down toward +X
  pyramid: () => [
    { pts: square.map(([x, y]): V3 => [x, y, 0]).reverse() },
    ...square.map((a, i) => { const b = square[(i + 1) % 4]; return { pts: [[a[0], a[1], 0], [b[0], b[1], 0], [0, 0, 1.8]] as V3[] } }),
  ],
  tube: () => prism(circle(32), 0, 1.5, [hole(32, 0.72)]),
  halfSphere: () => sphereFaces(0, 1),
  paraboloid: () => revolve(Array.from({ length: 12 }, (_, i) => { const r = 1 - i / 11; return [r, 1.7 * (1 - r * r)] as P2 }), 28),
  roof: () => xzPrism([[-1, 0], [1, 0], [0, 1.1]]),
  polygon: () => prism(circle(6, 1, Math.PI / 6), 0, 1.2),
  star: () => prism(starProfile(5, 0.45), 0, 0.55),
  heart: () => prism(heartProfile(), 0, 0.5),
  roundRoof: () => xzPrism(Array.from({ length: 17 }, (_, i) => [Math.cos((Math.PI * i) / 16), Math.sin((Math.PI * i) / 16)] as P2)),
  icosahedron: () => icosahedronFaces(),
  gear: () => prism(gearProfile(12), 0, 0.5, [hole(16, 0.25)]),
  arrow: () => prism([[-1, -0.25], [0.15, -0.25], [0.15, -0.7], [1, 0], [0.15, 0.7], [0.15, 0.25], [-1, 0.25]], 0, 0.35),
  nut: () => prism(circle(6, 1, Math.PI / 6), 0, 0.75, [hole(24, 0.5)]),
  screw: () => [
    ...revolve([[0.38, 0], [0.38, 1.6]], 24, true, false),
    ...helixTube(5, 0.4, 0.07, 0.12, 1.5, 120, 6),
    ...prism(circle(6, 0.85, Math.PI / 6), 1.6, 2.05),
  ],
  spring: () => helixTube(5, 0.8, 0.16, 0.16, 1.9, 140, 10),
  thread: () => [
    ...revolve([[0.38, 0], [0.38, 1.9]], 24, true, true),
    ...helixTube(5, 0.4, 0.07, 0.12, 1.85, 140, 8),
  ],
  threadedHole: () => [
    ...prism(square, 0, 0.9, [hole(24, 0.5)]),
    ...helixTube(5, 0.5, 0.05, 0.05, 0.85, 90, 3),
  ],
  sketch: () => prism(square, 0, 0.15), // thin flat slab: reads as a drawn plate, unlike the tall box
}

function textIcon(color: string): React.ReactNode {
  return (
    <>
      <rect x="10" y="14" width="36" height="28" rx="3" fill={color} stroke={shade(color, 10)} strokeWidth={1.2} />
      <text x="28" y="34" textAnchor="middle" fontSize="14" fontWeight="bold" fill={shade(color, 90)} fontFamily="system-ui">A</text>
    </>
  )
}

const cache = new Map<string, React.ReactNode>()

/** Renders the icon for a shape kind as an SVG element (projected once per kind + colour). */
export function ShapeIcon({ kind, color }: { kind: ShapeKind; color: string }): React.ReactElement {
  const key = `${kind}|${color}`
  let body = cache.get(key)
  if (body === undefined) {
    const model = kind === 'mesh' ? MODELS.box : MODELS[kind]
    body = kind === 'text' ? textIcon(color) : model ? renderFaces(model(), color) : null
    cache.set(key, body)
  }
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56" width="56" height="56">
      {body}
    </svg>
  )
}
