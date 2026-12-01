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

import * as THREE from 'three'
import { svgShapesToContours, contoursToMeshAsset } from '../src/io/svg'

describe('SVG import geometry (was producing an empty mesh)', () => {
  const sq = (x0: number, y0: number, s: number) => {
    const p = new THREE.Shape()
    p.moveTo(x0, y0); p.lineTo(x0 + s, y0); p.lineTo(x0 + s, y0 + s); p.lineTo(x0, y0 + s); p.closePath()
    return p
  }
  const volumeOf = (asset: { positions: number[]; indices: number[] }) => {
    const mesh = new wasm.Mesh({ numProp: 3, vertProperties: new Float32Array(asset.positions), triVerts: new Uint32Array(asset.indices) })
    mesh.merge()
    const m = new wasm.Manifold(mesh)
    const v = m.volume(); m.delete()
    return v
  }
  it('square with a square hole extrudes to (outer² − inner²)·h, scaled to 50 mm width', () => {
    const outer = sq(0, 0, 40)
    const hole = new THREE.Path(); hole.moveTo(10, 10); hole.lineTo(10, 30); hole.lineTo(30, 30); hole.lineTo(30, 10); hole.closePath()
    outer.holes.push(hole)
    const asset = contoursToMeshAsset(wasm, svgShapesToContours([outer]), 5, 50)
    const k = 50 / 40
    expect(volumeOf(asset)).toBeCloseTo((40 * 40 - 20 * 20) * k * k * 5, 3)
  })
  it('two separate filled shapes are both kept', () => {
    const asset = contoursToMeshAsset(wasm, svgShapesToContours([sq(0, 0, 10), sq(20, 0, 10)]), 2, 30)
    const k = 30 / 30
    expect(volumeOf(asset)).toBeCloseTo(2 * 100 * k * k * 2, 3)
  })
})
