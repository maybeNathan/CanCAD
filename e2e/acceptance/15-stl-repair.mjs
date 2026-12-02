// 15 — STL repair toast: build a broken binary STL in-test (a 20 mm cube with
// ONE triangle removed → open hole), import it via the file input, and assert
// the warning toast ("…was repaired") appears and the node's world bbox is
// exactly 20×20×20 (hole patched, not voxel-rebuilt).
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

// Write a binary STL of a 20 mm cube (12 triangles, 36 vertices) with triangle
// `skipTri` omitted. Returns the temp file path.
function writeBrokenCubeStl(skipTri) {
  const s = 20
  // 8 corners (x: 0..s, y: 0..s, z: 0..s)
  const C = [
    [0, 0, 0], [s, 0, 0], [s, s, 0], [0, s, 0],
    [0, 0, s], [s, 0, s], [s, s, s], [0, s, s],
  ]
  // 12 outward-facing triangles: [i, j, k] are corner indices.
  const F = [
    [0, 2, 1], [0, 3, 2], // bottom (z=0, -Z)
    [4, 5, 6], [4, 6, 7], // top (z=s, +Z)
    [0, 1, 5], [0, 5, 4], // y=0 (-Y)
    [2, 3, 7], [2, 7, 6], // y=s (+Y)
    [1, 2, 6], [1, 6, 5], // x=s (+X)
    [0, 4, 7], [0, 7, 3], // x=0 (-X)
  ]

  const tris = F.filter((_, i) => i !== skipTri)
  const buf = Buffer.alloc(80 + 4 + tris.length * 50)
  buf.write('BoolForge broken cube (one triangle removed)', 0, 'ascii')
  buf.writeUInt32LE(tris.length, 80, true)
  let off = 84
  for (const [a, b, c] of tris) {
    // Normal (unused by the parser, but kept valid).
    buf.writeFloatLE(0, off, true); buf.writeFloatLE(0, off + 4, true); buf.writeFloatLE(0, off + 8, true)
    let p = off + 12
    for (const vi of [a, b, c]) {
      buf.writeFloatLE(C[vi][0], p, true)
      buf.writeFloatLE(C[vi][1], p + 4, true)
      buf.writeFloatLE(C[vi][2], p + 8, true)
      p += 12
    }
    buf.writeUInt16LE(0, off + 48, true)
    off += 50
  }
  const p = path.join(os.tmpdir(), `boolforge-broken-cube-${process.pid}.stl`)
  fs.writeFileSync(p, buf)
  return p
}

export default async (page) => {
  await page.waitForSelector('canvas')
  await page.waitForFunction(() => !!(window.__bf && window.__bf.getState))
  await page.waitForTimeout(400)

  const stlPath = writeBrokenCubeStl(2) // drop one bottom-face triangle → hole
  console.log('Broken STL written:', stlPath, `${fs.statSync(stlPath).size} bytes`)

  // ── Import via the hidden multi-file input (setInputFiles) ──
  const input = page.locator('input[type="file"][accept*=".stl"]')
  if ((await input.count()) === 0) throw new Error('No STL import input found')
  await input.first().setInputFiles([stlPath])

  // Wait for the mesh node to appear.
  await page.waitForFunction(() => {
    const s = window.__bf.getState()
    return Object.values(s.doc.nodes).filter((n) => n.type === 'shape' && n.kind === 'mesh').length >= 1
  }, { timeout: 20000 })
  await page.waitForTimeout(800) // let evaluateLocal run and the toast render

  // ── Assert the repair toast appeared ──
  const toastEl = await page.locator('.bf-toast', { hasText: 'repaired' }).first()
  const toastVisible = (await toastEl.count()) > 0
  const toastText = toastVisible ? (await toastEl.textContent()).trim() : ''
  console.log('Repair toast:', toastText || '(none)')
  if (!toastVisible) throw new Error('Expected a toast containing "repaired" after importing the broken STL')
  if (!toastText.includes('had mesh errors and was repaired (patched holes)')) {
    throw new Error(`Toast text unexpected: ${toastText}`)
  }

  // ── Assert world bbox ≈ 20×20×20 (±1 mm) ──
  const info = await page.evaluate(() => {
    const s = window.__bf.getState()
    const nodes = Object.values(s.doc.nodes).filter((n) => n.type === 'shape' && n.kind === 'mesh')
    const n = nodes[0]
    const bb = window.__bf.worldBBox(n.id)
    return {
      name: n.name,
      size: [bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]],
      pos: n.transform.position,
    }
  })
  console.log(`Node "${info.name}" world size: ${info.size.map((v) => v.toFixed(2)).join(' × ')} mm`)
  for (let i = 0; i < 3; i++) {
    if (Math.abs(info.size[i] - 20) > 0.01) {
      throw new Error(`Expected dimension ${i} = 20 mm (±0.01), got ${info.size[i].toFixed(2)} mm`)
    }
  }

  console.log('PASS: broken STL imported, repaired toast shown, hole patched, bbox = 20×20×20')
}
