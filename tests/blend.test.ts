import { describe, it, expect, beforeAll } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import { blendFillet, smoothMax, toPartMesh } from '../src/geometry/blend'

let wasm: any
beforeAll(async () => { wasm = await initKernel() })

const organic = (parts: any[], r: number) => {
  const plain = wasm.Manifold.union(parts)
  const f = blendFillet(wasm, parts.map(toPartMesh), r)
  if (!f) return { plain, joined: plain, fillet: null as any }
  return { plain, joined: plain.add(f), fillet: f }
}

describe('smoothMax', () => {
  it('equals max far apart, adds k/4 when equal', () => {
    expect(smoothMax(5, -5, 2)).toBe(5)
    expect(smoothMax(1, 1, 2)).toBeCloseTo(1.5, 9)
  })
})

describe('blendFillet (organic join)', () => {
  it('cylinder standing on a box gets a fillet ring at the joint, nothing elsewhere', () => {
    const box = wasm.Manifold.cube([40, 40, 10], true).translate([0, 0, 5])
    const cyl = wasm.Manifold.cylinder(20, 8, 8, 64).translate([0, 0, 10])
    const t0 = performance.now()
    const { plain, joined, fillet } = organic([box, cyl], 3)
    console.log(`blend box+cyl r=3: ${(performance.now() - t0).toFixed(0)} ms, +${(joined.volume() - plain.volume()).toFixed(1)} mm³`)
    expect(fillet).not.toBeNull()
    const added = joined.volume() - plain.volume()
    // concave quarter-round of radius ~r around a circle of radius 8: ≈ 2π·(8 + r/3)·r²(1 − π/4); generous band
    const expected = 2 * Math.PI * 9 * 9 * (1 - Math.PI / 4)
    expect(added).toBeGreaterThan(expected * 0.3)
    expect(added).toBeLessThan(expected * 3)
    // the fillet sits at the joint: inside a ring just around the cylinder base, never at the box corners or the cylinder top
    const fb = fillet.boundingBox()
    expect(fb.max[2]).toBeLessThan(10 + 5)
    expect(fb.min[2]).toBeGreaterThan(10 - 3) // the sunk fillet edge hides a little inside the plate
    expect(Math.max(-fb.min[0], fb.max[0])).toBeLessThan(8 + 6)
    // bbox of the whole is unchanged (fillet is concave, inside the hull)
    const a = plain.boundingBox(), b = joined.boundingBox()
    for (let i = 0; i < 3; i++) { expect(b.min[i]).toBeCloseTo(a.min[i], 3); expect(b.max[i]).toBeCloseTo(a.max[i], 3) }
    expect(joined.genus()).toBe(0)
  })

  it('bigger radius adds more material', () => {
    const box = wasm.Manifold.cube([40, 40, 10], true).translate([0, 0, 5])
    const cyl = wasm.Manifold.cylinder(20, 8, 8, 64).translate([0, 0, 10])
    const v2 = organic([box, cyl], 2), v5 = organic([box, cyl], 5)
    expect(v5.joined.volume() - v5.plain.volume()).toBeGreaterThan(v2.joined.volume() - v2.plain.volume())
  })

  it('parts far apart: nothing added', () => {
    const a = wasm.Manifold.cube([10, 10, 10]), b = wasm.Manifold.cube([10, 10, 10]).translate([40, 0, 0])
    expect(blendFillet(wasm, [a, b].map(toPartMesh), 3)).toBeNull()
  })

  it('small gap closer than the radius gets bridged (organic)', () => {
    const a = wasm.Manifold.sphere(8, 48), b = wasm.Manifold.sphere(8, 48).translate([17, 0, 0])
    const { plain, joined } = organic([a, b], 4)
    expect(plain.decompose().length).toBe(2)
    expect(joined.decompose().length).toBe(1)
  })

  it('single part: null', () => {
    expect(blendFillet(wasm, [toPartMesh(wasm.Manifold.cube([5, 5, 5]))], 2)).toBeNull()
  })
})

describe('organic join through the document', () => {
  it('a group with blend evaluates to the smooth union; removing it restores the hard seam', async () => {
    const { emptyDoc } = await import('../src/model/types')
    const { addShape, groupNodes, setBlend } = await import('../src/model/ops')
    const { evaluateLocal, clearEvalCache } = await import('../src/geometry/evaluate')
    clearEvalCache()
    let doc = emptyDoc()
    const a = addShape(doc, { kind: 'box', size: [40, 40, 10] }); doc = a.doc
    const b = addShape(doc, { kind: 'cylinder', size: [16, 16, 20], transform: { position: [0, 0, 10] } }); doc = b.doc
    const g = groupNodes(doc, [a.id, b.id]); doc = g.doc
    const plainVol = evaluateLocal(doc, g.id).volume()
    const blended = setBlend(doc, [g.id], { radius: 3 })
    const blendVol = evaluateLocal(blended, g.id).volume()
    expect(blendVol).toBeGreaterThan(plainVol + 20)
    const back = setBlend(blended, [g.id], undefined)
    expect(evaluateLocal(back, g.id).volume()).toBeCloseTo(plainVol, 3)
    // non-groups are ignored
    expect(setBlend(doc, [a.id], { radius: 3 })).toBe(doc)
  })
})

describe('organic join via the worker runner (placeholder → swap)', () => {
  it('shows the hard seam until the job lands, then the blend; export waits for it', async () => {
    const { emptyDoc } = await import('../src/model/types')
    const { addShape, groupNodes, setBlend } = await import('../src/model/ops')
    const { evaluateLocal, clearEvalCache } = await import('../src/geometry/evaluate')
    const { setShellRunner, flushShells, clearShellCache } = await import('../src/geometry/shellRouting')
    const { blendFillet } = await import('../src/geometry/blend')
    clearEvalCache(); clearShellCache()
    let calls = 0
    setShellRunner(async (job: any) => {
      calls++
      expect(job.op).toBe('blend')
      const f = blendFillet(wasm, job.parts, job.radius)
      if (!f) return { positions: new Float32Array(0), indices: new Uint32Array(0) }
      const m = f.getMesh()
      return { positions: Float32Array.from(m.vertProperties), indices: Uint32Array.from(m.triVerts) }
    })
    try {
      let doc = emptyDoc()
      const a = addShape(doc, { kind: 'box', size: [40, 40, 10] }); doc = a.doc
      const b = addShape(doc, { kind: 'cylinder', size: [16, 16, 20], transform: { position: [0, 0, 10] } }); doc = b.doc
      const g = groupNodes(doc, [a.id, b.id]); doc = g.doc
      const plain = evaluateLocal(doc, g.id).volume()
      doc = setBlend(doc, [g.id], { radius: 3 })
      expect(evaluateLocal(doc, g.id).volume()).toBeCloseTo(plain, 3) // placeholder = hard seam
      await flushShells()
      const { useShellStore } = await import('../src/geometry/shellStore')
      expect(useShellStore.getState().pending).toBe(0)
      expect(evaluateLocal(doc, g.id).volume()).toBeGreaterThan(plain + 20)
      evaluateLocal(doc, g.id)
      expect(calls).toBe(1) // cached, not recomputed
    } finally {
      setShellRunner(null)
      clearShellCache()
    }
  })
})
