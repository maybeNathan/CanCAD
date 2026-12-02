import { describe, it, expect, beforeAll } from 'vitest'
import fs from 'fs'
import { initKernel } from '../src/geometry/kernel'
import { repairToManifold } from '../src/geometry/meshRepair'
import { parseSTL } from '../src/io/stl'
import type { MeshAsset } from '../src/model/types'

let wasm: any
beforeAll(async () => { wasm = await initKernel() })

// 20 mm box as a triangle soup (no shared vertices — like a raw STL)
function boxSoup(): { positions: number[]; indices: number[] } {
  const m = wasm.Manifold.cube([20, 20, 20], true).getMesh()
  const positions: number[] = [], indices: number[] = []
  for (let f = 0; f < m.numTri; f++) {
    for (let c = 0; c < 3; c++) {
      const v = m.triVerts[3 * f + c]
      positions.push(m.vertProperties[v * 3], m.vertProperties[v * 3 + 1], m.vertProperties[v * 3 + 2])
      indices.push(3 * f + c)
    }
  }
  return { positions, indices }
}
const asset = (p: { positions: number[]; indices: number[] }): MeshAsset => ({ id: 'a', name: 'a', ...p } as any)

describe('repairToManifold', () => {
  it('clean fixtures need no repair', () => {
    for (const f of ['gogo.stl', 'bombul.stl', 'case.stl']) {
      const b = fs.readFileSync(`tests/fixtures/stl/${f}`)
      const p = parseSTL(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
      const { report } = repairToManifold(wasm, asset(p))
      expect(report.method).toBe('none')
    }
  })

  it('unwelded seams (vertices nudged 1e-6) → repaired by weld, volume ≈ box', () => {
    const s = boxSoup()
    for (let i = 0; i < s.positions.length; i += 9) s.positions[i] += 1e-6
    const { manifold, report } = repairToManifold(wasm, asset(s))
    expect(['none', 'weld']).toContain(report.method)
    expect(manifold.volume()).toBeCloseTo(8000, 0)
  })

  it('duplicated triangles → weld repair', () => {
    const s = boxSoup()
    s.indices.push(...s.indices.slice(0, 6).map((i) => i))
    const { manifold, report } = repairToManifold(wasm, asset(s))
    expect(report.method).toBe('weld')
    expect(manifold.volume()).toBeCloseTo(8000, 0)
  })

  it('missing triangle (open hole) → hole fill, exact box', () => {
    const s = boxSoup()
    s.indices.splice(0, 3)
    const { manifold, report } = repairToManifold(wasm, asset(s))
    expect(report.method).toBe('fill')
    expect(manifold.volume()).toBeCloseTo(8000, 3)
    expect(manifold.numTri()).toBe(12)
  })

  it('whole face missing (square hole) and two separate holes → hole fill, exact', () => {
    const s = boxSoup()
    // triangles 0..11; drop a full face (2 tris sharing an edge) and one tri on another face
    const m = wasm.Manifold.cube([20, 20, 20], true).getMesh()
    const normalOf = (f: number) => {
      const v = [0, 1, 2].map((c) => m.triVerts[3 * f + c])
      const p = v.map((i) => [m.vertProperties[3 * i], m.vertProperties[3 * i + 1], m.vertProperties[3 * i + 2]])
      const e1 = p[1].map((x, k) => x - p[0][k]), e2 = p[2].map((x, k) => x - p[0][k])
      return [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]].map(Math.sign).join()
    }
    const top = [...Array(12).keys()].filter((f) => normalOf(f) === '0,0,1')
    const bottomOne = [...Array(12).keys()].find((f) => normalOf(f) === '0,0,-1')!
    const drop = new Set([...top, bottomOne])
    s.indices = s.indices.filter((_, i) => !drop.has(Math.floor(i / 3)))
    const { manifold, report } = repairToManifold(wasm, asset(s))
    expect(report.method).toBe('fill')
    expect(manifold.volume()).toBeCloseTo(8000, 3)
  })

  it('cylinder with its cap removed (many-sided convex hole) → hole fill, exact', () => {
    const cyl = wasm.Manifold.cylinder(10, 8, 8, 48)
    const m = cyl.getMesh()
    const positions = Array.from(m.vertProperties as Float32Array)
    const indices: number[] = []
    for (let f = 0; f < m.numTri; f++) {
      const t = [0, 1, 2].map((c) => m.triVerts[3 * f + c])
      if (t.every((v) => positions[3 * v + 2] > 9.999)) continue // top cap
      indices.push(...t)
    }
    const { manifold, report } = repairToManifold(wasm, asset({ positions, indices }))
    expect(report.method).toBe('fill')
    expect(manifold.volume()).toBeCloseTo(cyl.volume(), 2)
  })

  it('non-convex (L-shaped) hole → hole fill, exact', () => {
    const L = wasm.Manifold.union(wasm.Manifold.cube([20, 10, 5]), wasm.Manifold.cube([10, 20, 5]))
    const m = L.getMesh()
    const positions = Array.from(m.vertProperties as Float32Array)
    const indices: number[] = []
    for (let f = 0; f < m.numTri; f++) {
      const t = [0, 1, 2].map((c) => m.triVerts[3 * f + c])
      if (t.every((v) => positions[3 * v + 2] > 4.999)) continue // whole L-shaped top
      indices.push(...t)
    }
    const { manifold, report } = repairToManifold(wasm, asset({ positions, indices }))
    expect(report.method).toBe('fill')
    expect(manifold.volume()).toBeCloseTo(L.volume(), 2)
  })

  it('two overlapping boxes as one soup (self-intersecting) → solid union-like volume', () => {
    const a = boxSoup(), b = boxSoup()
    const off = a.positions.length / 3
    for (let i = 0; i < b.positions.length; i += 3) b.positions[i] += 10
    const s = { positions: [...a.positions, ...b.positions], indices: [...a.indices, ...b.indices.map((i) => i + off)] }
    const { manifold } = repairToManifold(wasm, asset(s))
    // union is 30×20×20 = 12000; a hull would be the same here, so also check it isn't 16000 (sum)
    expect(Math.abs(manifold.volume() - 12000) / 12000).toBeLessThan(0.06)
  })
})
