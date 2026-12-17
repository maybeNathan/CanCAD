// CanCAD — sketch node document integration: ops -> evaluate -> save/load -> STL export.
// Pure logic only; the drawing UI (toolbar/overlay) comes in a later cycle.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { initKernel } from '../src/geometry/kernel'
import { evaluateLocal, worldBBox, clearEvalCache } from '../src/geometry/evaluate'
import { primsBBox } from '../src/geometry/sketch'
import { addShape, updateNode } from '../src/model/ops'
import { emptyDoc, type Doc, type SketchSpec, type Vec3 } from '../src/model/types'
import { serializeDoc, parseDoc } from '../src/io/project'
import { meshFromManifold, exportSTLBinary, parseSTL } from '../src/io/stl'

let wasm: any

beforeAll(async () => {
  wasm = await initKernel()
})

beforeEach(() => {
  clearEvalCache()
})

const rect: SketchSpec = {
  height: 5,
  profiles: [{ type: 'polyline', points: [[0, 0], [20, 0], [20, 10], [0, 10]] }],
}

/**
 * Add a sketch node. `size` defaults to the profile footprint, i.e. the
 * fit-scale is 1 and the node renders its profiles exactly as stored — the
 * shape the sketch tool writes (and, for the profiles used here, exactly what
 * the OLD version wrote too: it stored the same size).
 */
function sketchDoc(
  sketch: SketchSpec,
  position: Vec3 = [0, 0, 0],
  size?: Vec3,
): { doc: Doc; id: string } {
  const bb = primsBBox(sketch.profiles)!
  const footprint: Vec3 = [bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], sketch.height]
  return addShape(emptyDoc('sketch test'), {
    kind: 'sketch',
    sketch,
    size: size ?? footprint,
    transform: { position },
  })
}

/** Signed volume of a closed triangle mesh. For a watertight mesh this matches the
 *  solid's volume — the STL round-trip check used below. */
function meshVolume(positions: ArrayLike<number>, indices: ArrayLike<number>): number {
  let v = 0
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3
    const b = indices[i + 1] * 3
    const c = indices[i + 2] * 3
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2]
    const bx = positions[b], by = positions[b + 1], bz = positions[b + 2]
    const cx = positions[c], cy = positions[c + 1], cz = positions[c + 2]
    v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)
  }
  return v / 6
}

describe('sketch node in the document', () => {
  it('addShape kind=sketch stores the spec; evaluateLocal extrudes 20x10 h5 to 1000 mm^3', () => {
    const { doc, id } = sketchDoc(rect)
    const node = doc.nodes[id]
    expect(node.kind).toBe('sketch')
    expect(node.sketch).toEqual(rect)
    const m = evaluateLocal(doc, id)
    const vol = m.volume()
    expect(Math.abs(vol - 1000) / 1000).toBeLessThan(0.01)
  })

  it('a ring inside the rect is a hole (even-odd): rect w/ circle r3 hole', () => {
    const spec: SketchSpec = {
      height: 5,
      profiles: [
        { type: 'polyline', points: [[0, 0], [20, 0], [20, 10], [0, 10]] },
        { type: 'circle', cx: 10, cy: 5, r: 3 },
      ],
    }
    const { doc, id } = sketchDoc(spec)
    const m = evaluateLocal(doc, id)
    // 64-gon r3 area ~ 28.22 mm^2 -> volume ~ 1000 - 141.1 ~ 858.9
    const vol = m.volume()
    expect(Math.abs(vol - 858.9) / 858.9).toBeLessThan(0.02)
    expect(m.genus()).toBe(1) // one through hole
  })

  it('OLD-style doc (profiles as drawn, node at the workplane origin) keeps its world bbox', () => {
    // The old convention — position = workplane origin, profiles kept as drawn —
    // was the bug: the solid hung away from the node origin, so rotate/mirror
    // pivoted on the wrong point. Such a document still has to render exactly
    // as it did: size == profile bbox, so the fit-scale is 1 and scaling about
    // the bbox center is the identity.
    const { doc, id } = sketchDoc(rect, [100, 50, 0])
    const bb = worldBBox(doc, id)
    expect(bb.min[0]).toBeCloseTo(100, 6)
    expect(bb.min[1]).toBeCloseTo(50, 6)
    expect(bb.max[0]).toBeCloseTo(120, 6)
    expect(bb.max[1]).toBeCloseTo(60, 6)
    expect(bb.max[2]).toBeCloseTo(5, 6)
    expect(Math.abs(evaluateLocal(doc, id).volume() - 1000) / 1000).toBeLessThan(0.01)
  })

  it('new convention: centered profiles, node origin at the footprint center', () => {
    // The same 20x10 rectangle the tool now writes: profiles centered on (0,0),
    // the node placed where the footprint center is → identical world bbox.
    const centered: SketchSpec = {
      height: 5,
      profiles: [{ type: 'polyline', points: [[-10, -5], [10, -5], [10, 5], [-10, 5]] }],
    }
    const { doc, id } = sketchDoc(centered, [100, 50, 0])
    const bb = worldBBox(doc, id)
    expect(bb.min.map((v) => +v.toFixed(6))).toEqual([90, 45, 0])
    expect(bb.max.map((v) => +v.toFixed(6))).toEqual([110, 55, 5])
    expect(Math.abs(evaluateLocal(doc, id).volume() - 1000) / 1000).toBeLessThan(0.01)
  })

  it('survives save/load round-trip (serializeDoc -> parseDoc) and still evaluates', () => {
    const { doc, id } = sketchDoc(rect)
    const reloaded = parseDoc(serializeDoc(doc))
    const node = reloaded.nodes[id]
    expect(node.sketch).toEqual(rect)
    const m = evaluateLocal(reloaded, id)
    expect(Math.abs(m.volume() - 1000) / 1000).toBeLessThan(0.01)
  })

  it('H (size[2]) is the extrusion height; sketch.height is only the fallback', () => {
    const { doc, id } = sketchDoc(rect)
    // H drives the extrusion (the Inspector's "Extrude" field is gone).
    const taller = updateNode(doc, id, { size: [20, 10, 10] })
    expect(Math.abs(evaluateLocal(taller, id).volume() - 2000) / 2000).toBeLessThan(0.01)
    // Editing sketch.height alone no longer changes the geometry...
    const staleHeight = updateNode(doc, id, { sketch: { ...rect, height: 99 } })
    expect(Math.abs(evaluateLocal(staleHeight, id).volume() - 1000) / 1000).toBeLessThan(0.01)
    // ...but it still carries docs whose size has no height (hand-written/ancient).
    const noH = updateNode(doc, id, { size: [20, 10, 0], sketch: { ...rect, height: 8 } })
    expect(Math.abs(evaluateLocal(noH, id).volume() - 1600) / 1600).toBeLessThan(0.01)
  })

  it('W (size[0]) scales the footprint: 20 -> 40 doubles the volume', () => {
    const { doc, id } = sketchDoc(rect)
    const wide = updateNode(doc, id, { size: [40, 10, 5] })
    expect(Math.abs(evaluateLocal(wide, id).volume() - 2000) / 2000).toBeLessThan(0.01)
    // Scaling is about the profile bbox center, so the footprint stays put.
    const bb = worldBBox(wide, id)
    expect(bb.min[0]).toBeCloseTo(-10, 6)
    expect(bb.max[0]).toBeCloseTo(30, 6)
    const tall = updateNode(doc, id, { size: [20, 20, 5] })
    expect(Math.abs(evaluateLocal(tall, id).volume() - 2000) / 2000).toBeLessThan(0.01)
  })

  it('exports a watertight STL: parsed mesh volume matches the solid, genus 0', () => {
    const { doc, id } = sketchDoc(rect)
    const m = evaluateLocal(doc, id)
    expect(m.genus()).toBe(0) // simple closed solid
    const mesh = meshFromManifold(m)
    expect(mesh.indices.length).toBeGreaterThan(0)
    const stl = exportSTLBinary(mesh)
    const parsed = parseSTL(stl)
    const vol = meshVolume(parsed.positions, parsed.indices)
    expect(Math.abs(Math.abs(vol) - 1000) / 1000).toBeLessThan(0.01)
  })

  it('kind sketch without a payload evaluates to empty (old docs / placeholders safe)', () => {
    const { doc, id } = addShape(emptyDoc('empty sketch'), { kind: 'sketch' })
    const m = evaluateLocal(doc, id)
    expect(m.isEmpty()).toBe(true)
  })
})