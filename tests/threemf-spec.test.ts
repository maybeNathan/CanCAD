import { describe, it, expect } from 'vitest'
import fs from 'fs'
import { export3MF, parse3MF } from '../src/io/threemf'
import { writeZip } from '../src/io/zip'

const tet = { positions: [0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10], indices: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3] }
const enc = (s: string) => new TextEncoder().encode(s)
const ab = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer
const modelXml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06">${body}</model>`
const TET_MESH = `<mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/><vertex x="0" y="10" z="0"/><vertex x="0" y="0" z="10"/></vertices>
<triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/><triangle v1="0" v2="3" v3="2"/><triangle v1="1" v2="2" v3="3"/></triangles></mesh>`
const bbox = (p: number[]) => {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[i + a]); hi[a] = Math.max(hi[a], p[i + a]) }
  return [...lo, ...hi]
}

describe('3MF (core spec)', () => {
  it('export writes spec structure: <vertices>/<triangles>, v1 v2 v3, object id ≥ 1, proper rels', () => {
    const zip = export3MF(tet as any, 'tet')
    const txt = new TextDecoder('latin1').decode(zip)
    expect(txt).toContain('<vertices>')
    expect(txt).toContain('<triangle v1="0" v2="2" v3="1"/>')
    expect(txt).toContain('<object id="1" type="model"')
    expect(txt).toContain('<item objectid="1"/>')
    expect(txt).toContain('Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"')
    expect(txt).not.toContain('vertexIds')
  })

  it('round-trips through parse3MF', async () => {
    const objs = await parse3MF(ab(export3MF(tet as any, 'tet')))
    expect(objs).toHaveLength(1)
    expect(objs[0].indices).toEqual(tet.indices)
    expect(bbox(objs[0].positions)).toEqual([0, 0, 0, 10, 10, 10])
  })

  it('build item transform: translation is the LAST three numbers', async () => {
    const xml = modelXml(`<resources><object id="1" type="model">${TET_MESH}</object></resources>
<build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 100 50 5"/></build>`)
    const zip = writeZip([{ name: '3D/3dmodel.model', data: enc(xml) }])
    const [o] = await parse3MF(ab(zip))
    expect(bbox(o.positions)).toEqual([100, 50, 5, 110, 60, 15])
  })

  it('rotation uses row-vector convention (90° about Z maps +X to +Y)', async () => {
    const xml = modelXml(`<resources><object id="1" type="model">${TET_MESH}</object></resources>
<build><item objectid="1" transform="0 1 0 -1 0 0 0 0 1 0 0 0"/></build>`)
    const [o] = await parse3MF(ab(writeZip([{ name: '3D/3dmodel.model', data: enc(xml) }])))
    // vertex (10,0,0) → (0,10,0); vertex (0,10,0) → (-10,0,0)
    expect(o.positions.slice(3, 6).map((v) => Math.round(v))).toEqual([0, 10, 0])
    expect(o.positions.slice(6, 9).map((v) => Math.round(v))).toEqual([-10, 0, 0])
  })

  it('components across model parts (PrusaSlicer / Bambu layout)', async () => {
    const root = modelXml(`<resources><object id="5" type="model"><components>
<component p:path="/3D/Objects/object_1.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 20"/>
<component p:path="/3D/Objects/object_1.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 30 0 0"/>
</components></object></resources><build><item objectid="5" transform="1 0 0 0 1 0 0 0 1 1 1 0"/></build>`)
    const part = modelXml(`<resources><object id="1" type="model">${TET_MESH}</object></resources>`)
    const zip = writeZip([
      { name: '3D/3dmodel.model', data: enc(root) },
      { name: '3D/Objects/object_1.model', data: enc(part) },
    ])
    const [o] = await parse3MF(ab(zip))
    expect(o.indices.length / 3).toBe(8)
    expect(bbox(o.positions)).toEqual([1, 1, 0, 41, 11, 30])
  })

  it('real Bambu Studio file (components in 3D/Objects, DEFLATE) imports if present', async () => {
    const f = process.env.CANCAD_BAMBU_3MF ?? '' // optional local Bambu Studio file
    if (!f || !fs.existsSync(f)) return
    const b = fs.readFileSync(f)
    const objs = await parse3MF(ab(new Uint8Array(b)))
    expect(objs.length).toBeGreaterThan(0)
    expect(objs[0].indices.length).toBeGreaterThan(300)
  })
})
