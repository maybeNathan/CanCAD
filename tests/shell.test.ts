import { describe, it, expect, beforeAll } from 'vitest'
import fs from 'fs'
import { initKernel } from '../src/geometry/kernel'
import { shellManifold } from '../src/geometry/shell'
import { parseSTL } from '../src/io/stl'

let wasm: any
beforeAll(async () => { wasm = await initKernel() })

const box = (s: number) => wasm.Manifold.cube([s, s, s], true).translate([0, 0, s / 2])
// does the result contain material at point p? (tiny cube intersection)
const solidAt = (m: any, p: [number, number, number]) => {
  const probe = wasm.Manifold.cube([0.2, 0.2, 0.2], true).translate(p)
  const v = m.intersect(probe).volume()
  return v > 1e-6
}
const bboxOf = (m: any) => { const b = m.boundingBox(); return [...b.min, ...b.max] }
function loadFixture(name: string) {
  const b = fs.readFileSync(`tests/fixtures/stl/${name}`)
  const p = parseSTL(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
  const mesh = new wasm.Mesh({ numProp: 3, vertProperties: Float32Array.from(p.positions), triVerts: Uint32Array.from(p.indices) })
  mesh.merge()
  return new wasm.Manifold(mesh)
}

describe('shellManifold', () => {
  it('closed box 40³ @2mm: wall volume, hollow center, bbox unchanged', () => {
    const m = box(40)
    const s = shellManifold(wasm, m, { thickness: 2, open: 'none' })
    const expected = 40 ** 3 - 36 ** 3
    expect(Math.abs(s.volume() - expected) / expected).toBeLessThan(0.05)
    expect(solidAt(s, [0, 0, 20])).toBe(false)
    expect(solidAt(s, [0, 0, 1])).toBe(true)
    expect(solidAt(s, [0, 0, 39])).toBe(true)
    bboxOf(s).forEach((v, i) => expect(v).toBeCloseTo(bboxOf(m)[i], 6))
    expect(m.volume()).toBeCloseTo(64000, 3) // input untouched
  })

  it('open top: no lid, floor kept', () => {
    const s = shellManifold(wasm, box(40), { thickness: 2, open: 'top' })
    const expected = 40 ** 3 - 36 * 36 * 38
    expect(Math.abs(s.volume() - expected) / expected).toBeLessThan(0.05)
    expect(solidAt(s, [0, 0, 39.5])).toBe(false)
    expect(solidAt(s, [0, 0, 1])).toBe(true)
    expect(solidAt(s, [19.5, 0, 39.5])).toBe(true) // rim
  })

  it('open bottom: no floor, lid kept', () => {
    const s = shellManifold(wasm, box(40), { thickness: 2, open: 'bottom' })
    expect(solidAt(s, [0, 0, 0.5])).toBe(false)
    expect(solidAt(s, [0, 0, 39])).toBe(true)
  })

  it('sphere r=20 @3mm', () => {
    const sp = wasm.Manifold.sphere(20, 96)
    const s = shellManifold(wasm, sp, { thickness: 3, open: 'none' })
    const expected = sp.volume() * (1 - (17 / 20) ** 3)
    // Curved walls come out slightly thick (voxel quantization, ≈ +0.2 mm at h = 0.75): allow 8%.
    expect(Math.abs(s.volume() - expected) / expected).toBeLessThan(0.08)
  })

  it('wall thicker than the part → unchanged copy', () => {
    const m = wasm.Manifold.cube([10, 10, 3], true)
    const s = shellManifold(wasm, m, { thickness: 2, open: 'none' })
    expect(s.volume()).toBeCloseTo(300, 3)
  })

  it('real STLs hollow fast', () => {
    for (const [f, t] of [['case.stl', 1.2], ['gogo.stl', 1], ['bombul.stl', 1]] as const) {
      const m = loadFixture(f)
      const t0 = performance.now()
      const s = shellManifold(wasm, m, { thickness: t, open: 'none' })
      const ms = performance.now() - t0
      console.log(`shell ${f} @${t}mm: ${m.numTri()} tris, ${ms.toFixed(0)} ms, vol ${m.volume().toFixed(0)} → ${s.volume().toFixed(0)}`)
      expect(s.volume()).toBeGreaterThan(0)
      expect(s.volume()).toBeLessThanOrEqual(m.volume() + 1e-6)
      bboxOf(s).forEach((v, i) => expect(v).toBeCloseTo(bboxOf(m)[i], 4))
      expect(ms).toBeLessThan(6000)
    }
  }, 60000)
})
