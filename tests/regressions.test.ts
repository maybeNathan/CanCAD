// Regressions caught in orchestrator visual review.
import { describe, it, expect, beforeAll } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import { SHAPES } from '../src/geometry/shapes'

let wasm: any
beforeAll(async () => { wasm = await initKernel() })

const build = (kind: string, size: [number, number, number], over: Record<string, any> = {}) => {
  const d = SHAPES[kind as keyof typeof SHAPES]!
  const params = Object.fromEntries(d.params.map((p) => [p.key, p.default]))
  return d.build(wasm, size, { ...params, ...over }, { assets: {} })
}

describe('visual regressions', () => {
  it('text glyphs stay separate (letters were all re-centered onto each other)', () => {
    const m = build('text', [40, 12, 3], { text: 'I I I' })
    const parts = m.decompose()
    expect(parts.length).toBe(3)
    parts.forEach((p: any) => p.delete())
    m.delete()
  })
  it('spring is a coil, not a convex blob', () => {
    const [w, , h] = [20, 20, 30]
    const m = build('spring', [w, w, h])
    const cylVol = Math.PI * (w / 2) ** 2 * h
    expect(m.volume()).toBeLessThan(cylVol * 0.4)
    expect(m.volume()).toBeGreaterThan(cylVol * 0.02)
    // the coil axis is empty
    const probe = wasm.Manifold.cube([2, 2, 2], true).translate([0, 0, h / 2])
    const hit = m.intersect(probe)
    expect(hit.volume()).toBeLessThan(1e-6)
    ;[probe, hit, m].forEach((o: any) => o.delete())
  })
})
