// CanCAD — tests for true surface-to-surface distance (src/geometry/meshDistance.ts).
import { describe, it, expect } from 'vitest'
import { minSurfaceDistance, soupFromManifoldMesh } from '../src/geometry/meshDistance'

/** Build a non-indexed triangle soup (12 triangles) for an axis-aligned box. */
function boxSoup(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Float32Array {
  // 8 corners
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], // bottom
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], // top
  ]
  // 12 triangles (winding irrelevant for distance)
  const quads = [
    [0, 1, 2, 3], // bottom
    [4, 5, 6, 7], // top
    [0, 1, 5, 4], // front (y0)
    [2, 3, 7, 6], // back (y1)
    [1, 2, 6, 5], // right (x1)
    [3, 0, 4, 7], // left (x0)
  ]
  const pos: number[] = []
  for (const [a, b, c, d] of quads) {
    for (const idx of [a, b, c, a, c, d]) pos.push(...v[idx])
  }
  return new Float32Array(pos)
}

/**
 * Build a 12-triangle box soup from bounds, rotate every vertex about the X or Y axis
 * by angleDeg (right-handed), then translate. Used for bars whose closest features end
 * up in edge interiors.
 */
function transformedBoxSoup(
  bounds: [number, number, number, number, number, number],
  axis: 'x' | 'y',
  angleDeg: number,
  translate: [number, number, number],
): Float32Array {
  const soup = boxSoup(...bounds)
  const th = (angleDeg * Math.PI) / 180
  const c = Math.cos(th)
  const s = Math.sin(th)
  for (let v = 0; v < soup.length; v += 3) {
    let x = soup[v], y = soup[v + 1], z = soup[v + 2]
    if (axis === 'x') {
      const ny = y * c - z * s
      z = y * s + z * c
      y = ny
    } else {
      const nx = x * c + z * s
      z = -x * s + z * c
      x = nx
    }
    soup[v] = x + translate[0]
    soup[v + 1] = y + translate[1]
    soup[v + 2] = z + translate[2]
  }
  return soup
}

/** Flat plane at height z: n x n cells of size s (2 triangles per cell). */
function gridPlaneSoup(n: number, s: number, z: number): Float32Array {
  const pos = new Float32Array(n * n * 2 * 9)
  const half = (n * s) / 2
  let o = 0
  const put = (x: number, y: number) => {
    pos[o++] = x
    pos[o++] = y
    pos[o++] = z
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const x0 = -half + i * s, y0 = -half + j * s
      const x1 = x0 + s, y1 = y0 + s
      put(x0, y0); put(x1, y0); put(x1, y1)
      put(x0, y0); put(x1, y1); put(x0, y1)
    }
  }
  return pos
}

describe('minSurfaceDistance', () => {
  it('rejects invalid inputs', () => {
    expect(minSurfaceDistance(new Float32Array(0), new Float32Array(9))).toBeNull()
    expect(minSurfaceDistance(new Float32Array(10), new Float32Array(9))).toBeNull() // not %9
    expect(minSurfaceDistance(null as any, new Float32Array(9))).toBeNull()
  })

  it('measures a plain X-axis gap (face to face)', () => {
    const a = boxSoup(0, 0, 0, 10, 10, 10)
    const b = boxSoup(15, 0, 0, 25, 10, 10)
    const hit = minSurfaceDistance(a, b)!
    expect(hit.dist).toBeCloseTo(5, 6)
    expect(hit.pa[0]).toBeCloseTo(10, 6)
    expect(hit.pb[0]).toBeCloseTo(15, 6)
  })

  it('measures a Z gap the bbox would call overlapping (true face-to-face)', () => {
    // B sits directly above A, overlapping in XY: bbox-based measurement is useless here.
    const a = boxSoup(0, 0, 0, 10, 10, 10)
    const b = boxSoup(2, 2, 13, 8, 8, 23)
    const hit = minSurfaceDistance(a, b)!
    expect(hit.dist).toBeCloseTo(3, 6)
  })

  it('returns 0 for corner-touching boxes', () => {
    const a = boxSoup(0, 0, 0, 10, 10, 10)
    const b = boxSoup(10, 10, 10, 20, 20, 20)
    const hit = minSurfaceDistance(a, b)!
    expect(hit.dist).toBeCloseTo(0, 6)
  })

  it('returns 0 for interpenetrating boxes', () => {
    const a = boxSoup(0, 0, 0, 10, 10, 10)
    const b = boxSoup(5, 5, 5, 15, 15, 15)
    const hit = minSurfaceDistance(a, b)!
    expect(hit.dist).toBeCloseTo(0, 6)
  })

  it('measures edge-to-edge when no faces overlap (vertex sampling alone would miss it)', () => {
    // A: long bar along X. B: long bar along Y, lifted 0.5 above A's top and offset
    // 2mm in Y so NO face pair overlaps. True closest pair: A's top edge (y=10,z=10)
    // vs B's bottom edge (y=12,z=10.5) -> sqrt(2^2 + 0.5^2). Edge-midpoint samples hit it.
    const a = boxSoup(0, 0, 0, 50, 10, 10)
    const b = boxSoup(20, 12, 10.5, 30, 60, 20.5)
    const hit = minSurfaceDistance(a, b)!
    expect(hit.dist).toBeCloseTo(Math.sqrt(4 + 0.25), 6)
  })

  it('measures vertex-to-vertex diagonal gap', () => {
    const a = boxSoup(0, 0, 0, 10, 10, 10)
    const b = boxSoup(13, 13, 13, 23, 23, 23)
    const hit = minSurfaceDistance(a, b)!
    expect(hit.dist).toBeCloseTo(Math.sqrt(27), 6) // (3,3,3) corner-to-corner
  })

  it('is symmetric (swapping inputs gives the same distance)', () => {
    const a = boxSoup(0, 0, 0, 10, 10, 10)
    const b = boxSoup(20, 12, 10.5, 30, 60, 20.5)
    const ab = minSurfaceDistance(a, b)!
    const ba = minSurfaceDistance(b, a)!
    expect(ab.dist).toBeCloseTo(ba.dist, 9)
  })

  it('handles a many-triangle soup without blowing up (perf guard)', () => {
    // A fine grid of small boxes: ~2k triangles. Must finish fast and still find ~0
    // where two sub-boxes touch.
    const parts: Float32Array[] = []
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) {
        parts.push(boxSoup(i * 2, j * 2, 0, i * 2 + 2, j * 2 + 2, 2))
      }
    }
    const total = parts.reduce((n, p) => n + p.length, 0)
    const grid = new Float32Array(total)
    let o = 0
    for (const p of parts) { grid.set(p, o); o += p.length }
    const t0 = Date.now()
    const hit = minSurfaceDistance(grid, boxSoup(16, 16, 0, 18, 18, 2))!
    expect(Date.now() - t0).toBeLessThan(2000)
    expect(hit.dist).toBeLessThan(0.001)
  })

  it('measures true edge-to-edge between crossed bars (edge interiors, not samples)', () => {
    // Bar A: box x∈[-20,30], y∈[-2,2], z∈[-2,2], rotated 45° about X, then lifted so
    // its LOWEST edge (the ridge between its two bottom faces) is the line y=0, z=10,
    // x from -20 to 30. Bar B: box x∈[-2,2], y∈[-25,15], z∈[-2,2], rotated 45° about Y,
    // then lowered so its HIGHEST edge is the line x=0, z=2, y from -25 to 15.
    // The ridges cross above/below each other at (0,0): closest points (0,0,10) on A and
    // (0,0,2) on B — interior of both edges, so no vertex/midpoint/centroid sample hits
    // them (vertex sampling alone returns > 8 here). Only the exact edge-edge pass gets 8.
    const SQ2 = 2 * Math.SQRT2 // 2√2 ≈ 2.8284 — half-diagonal of the ±2 cross-section
    const barA = transformedBoxSoup([-20, -2, -2, 30, 2, 2], 'x', 45, [0, 0, 10 + SQ2])
    const barB = transformedBoxSoup([-2, -25, -2, 2, 15, 2], 'y', 45, [0, 0, 2 - SQ2])
    const hit = minSurfaceDistance(barA, barB)!
    expect(hit.dist).toBeCloseTo(8, 4) // soups are Float32; brief allows 1e-4
    expect(hit.pa[0]).toBeCloseTo(0, 4)
    expect(hit.pa[1]).toBeCloseTo(0, 4)
    expect(hit.pa[2]).toBeCloseTo(10, 4)
    expect(hit.pb[0]).toBeCloseTo(0, 4)
    expect(hit.pb[1]).toBeCloseTo(0, 4)
    expect(hit.pb[2]).toBeCloseTo(2, 4)
  })

  it('keeps a small box exact against a 180k-triangle mesh (perf guard must not drop triangles)', () => {
    // 12-triangle box 5 mm above a 300x300-cell plane (180,000 triangles). The old
    // perf guard subsampled the SMALL mesh down to ~1 triangle here and returned
    // garbage; the distance must come out 5 within 1e-3, fast.
    const box = boxSoup(0, 0, 0, 10, 10, 2)
    const plane = gridPlaneSoup(300, 1, -5)
    expect(plane.length / 9).toBe(180000)
    const t0 = Date.now()
    const hit = minSurfaceDistance(box, plane)!
    const elapsed = Date.now() - t0
    expect(hit.dist).toBeGreaterThan(5 - 1e-3)
    expect(hit.dist).toBeLessThan(5 + 1e-3)
    expect(elapsed).toBeLessThan(2000)
  }, 10_000)

  it('perf guard keeps the small mesh exact whichever face is closest (plane above)', () => {
    // Same setup, plane 5 mm ABOVE the box: the closest feature is now a TOP-face
    // triangle. The old guard reduced the box to its first triangle (a bottom-face
    // one) and returned ~7; the small mesh's triangles must never be dropped.
    const box = boxSoup(0, 0, 0, 10, 10, 2)
    const plane = gridPlaneSoup(300, 1, 7)
    const hit = minSurfaceDistance(box, plane)!
    expect(hit.dist).toBeGreaterThan(5 - 1e-3)
    expect(hit.dist).toBeLessThan(5 + 1e-3)
  }, 10_000)
})

describe('soupFromManifoldMesh', () => {
  it('expands an indexed mesh into a triangle soup', () => {
    // Fake manifold mesh: 4 vertices of a triangle, indexed [0,1,2].
    const mesh = {
      numVert: 4,
      numProp: 3,
      vertProperties: [0, 0, 0, 1, 0, 0, 0, 1, 0, 9, 9, 9],
      triVerts: [0, 1, 2],
    }
    const soup = soupFromManifoldMesh(mesh)!
    expect(soup.length).toBe(9)
    expect(Array.from(soup)).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0])
  })

  it('passes through non-indexed vertex order', () => {
    const mesh = { numVert: 3, numProp: 4, vertProperties: [0, 0, 0, 7, 1, 1, 1, 8, 2, 0, 0, 9], triVerts: null }
    const soup = soupFromManifoldMesh(mesh)!
    expect(Array.from(soup)).toEqual([0, 0, 0, 1, 1, 1, 2, 0, 0])
  })

  it('rejects empty / malformed meshes', () => {
    expect(soupFromManifoldMesh({ numVert: 0, numProp: 3, vertProperties: [] })).toBeNull()
    expect(soupFromManifoldMesh({ numVert: 3, numProp: 2, vertProperties: [0, 0] })).toBeNull()
  })
})
describe('minSurfaceDistance stays bounded for two big meshes', () => {
  it('two ~40k-triangle grids 3 mm apart finish quickly with a sane answer', () => {
    const grid = (n: number, z: number): Float32Array => {
      const out = new Float32Array(n * n * 2 * 9)
      let o = 0
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const x0 = i, y0 = j, x1 = i + 1, y1 = j + 1
        out.set([x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z], o)
        o += 18
      }
      return out
    }
    const t0 = performance.now()
    const hit = minSurfaceDistance(grid(140, 0), grid(140, 3))
    const ms = performance.now() - t0
    expect(hit).not.toBeNull()
    expect(hit!.dist).toBeCloseTo(3, 6)
    expect(ms).toBeLessThan(3000)
  }, 20000)
})
