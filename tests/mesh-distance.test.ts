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