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

import { evaluateWorld, clearEvalCache } from '../src/geometry/evaluate'
import { emptyDoc } from '../src/model/types'
import { addShape, groupNodes, updateNode } from '../src/model/ops'

describe('group cache invalidation (child edits must rebuild the group)', () => {
  const setup = () => {
    clearEvalCache()
    let doc = emptyDoc()
    const a = addShape(doc, { kind: 'box', size: [20, 20, 20], params: {}, color: '#f00' }); doc = a.doc
    const b = addShape(doc, { kind: 'cylinder', size: [10, 10, 30], params: {}, color: '#0f0', hole: true }); doc = b.doc
    const g = groupNodes(doc, [a.id, b.id])
    return { doc: g.doc, gid: g.id, holeId: b.id }
  }
  const vol = (doc: any, id: string) => evaluateWorld(doc, id).volume()
  it('moving a hole child inside the group changes the group geometry', () => {
    const { doc, gid, holeId } = setup()
    const v0 = vol(doc, gid)
    const moved = updateNode(doc, holeId, { transform: { position: [40, 0, 0], rotation: [0, 0, 0] } } as any)
    expect(vol(moved, gid)).toBeGreaterThan(v0 + 100) // hole no longer cuts the box
  })
  it('toggling a child from hole to solid changes the group geometry', () => {
    const { doc, gid, holeId } = setup()
    const v0 = vol(doc, gid)
    const solid = updateNode(doc, holeId, { hole: false } as any)
    expect(vol(solid, gid)).toBeGreaterThan(v0 + 100)
  })
  it('hiding a child changes the group geometry', () => {
    const { doc, gid, holeId } = setup()
    const v0 = vol(doc, gid)
    const hidden = updateNode(doc, holeId, { hidden: true } as any)
    expect(vol(hidden, gid)).toBeGreaterThan(v0 + 100)
  })
})

import { writeZip } from '../src/io/zip'

describe('zip writer layout (local header was 29 bytes — missing compression method)', () => {
  it('produces APPNOTE-conformant headers', () => {
    const data = new TextEncoder().encode('hello')
    const z = writeZip([{ name: '3D/3dmodel.model', data }, { name: 'b.txt', data }])
    const v = new DataView(z.buffer, z.byteOffset, z.byteLength)
    expect(v.getUint32(0, true)).toBe(0x04034b50)
    expect(v.getUint16(8, true)).toBe(0) // method: store
    expect(v.getUint16(26, true)).toBe('3D/3dmodel.model'.length)
    expect(new TextDecoder().decode(z.slice(30, 46))).toBe('3D/3dmodel.model')
    expect(new TextDecoder().decode(z.slice(46, 51))).toBe('hello')
    const eocd = z.length - 22
    expect(v.getUint32(eocd, true)).toBe(0x06054b50)
    expect(v.getUint16(eocd + 10, true)).toBe(2)
    const cd = v.getUint32(eocd + 16, true)
    expect(v.getUint32(cd, true)).toBe(0x02014b50)
    expect(v.getUint32(cd + 42, true)).toBe(0) // first local header offset
  })
})

describe('cylinder legacy bevel param (backward compat, never tested before)', () => {
  it('bevel > 0 chamfers the rims: exact bbox, less volume', () => {
    const plain = build('cylinder', [20, 20, 10], { filletTop: 0, filletBottom: 0 })
    const bev = build('cylinder', [20, 20, 10], { filletTop: 0, filletBottom: 0, bevel: 2 })
    const bb = bev.boundingBox()
    expect(bb.max[0] - bb.min[0]).toBeCloseTo(20, 3)
    expect(bb.max[2] - bb.min[2]).toBeCloseTo(10, 3)
    expect(bb.min[2]).toBeCloseTo(0, 3)
    expect(bev.volume()).toBeLessThan(plain.volume() * 0.98)
    expect(bev.volume()).toBeGreaterThan(plain.volume() * 0.6)
    plain.delete(); bev.delete()
  })
})

import { evaluateLocal } from '../src/geometry/evaluate'
describe('shell via evaluate', () => {
  it('a shelled box is hollow, and moving/renaming it does NOT rebuild the local geometry', () => {
    clearEvalCache()
    let doc = emptyDoc()
    const a = addShape(doc, { kind: 'box', size: [40, 40, 40], params: {}, color: '#f00' }); doc = a.doc
    doc = updateNode(doc, a.id, { shell: { thickness: 2, open: 'top' } } as any)
    const local = evaluateLocal(doc, a.id)
    const v = local.volume()
    expect(v).toBeLessThan(40 ** 3 * 0.4)
    const moved = updateNode(doc, a.id, { name: 'cup', transform: { position: [30, 5, 0], rotation: [0, 0, 45] } } as any)
    expect(evaluateLocal(moved, a.id)).toBe(local) // same cached object
    const thicker = updateNode(doc, a.id, { shell: { thickness: 4, open: 'top' } } as any)
    expect(evaluateLocal(thicker, a.id).volume()).toBeGreaterThan(v + 1000) // (rebuild frees the old cached object)
  })
})
