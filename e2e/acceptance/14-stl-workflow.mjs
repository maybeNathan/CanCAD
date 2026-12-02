// 14 — STL workflow: drag-drop multi import → side-by-side layout → selected-only
// Binary STL export (triangle count matches) → Shell inspector (2mm, open top) →
// IndexedDB autosave survives a reload.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const FIX = path.join(here, '..', '..', 'tests', 'fixtures', 'stl')
const CASE_PATH = path.join(FIX, 'case.stl')
const GOGO_PATH = path.join(FIX, 'gogo.stl')

const EPS = 1e-3

// Parse a binary STL ArrayBuffer in Node (independent of the app's parser).
function binaryStlInfo(buf) {
  const dv = new DataView(buf)
  if (buf.byteLength < 84) throw new Error('STL too small to be binary')
  const triCount = dv.getUint32(80, true)
  if (84 + triCount * 50 !== buf.byteLength) {
    throw new Error(`STL size mismatch: header says ${triCount} tris but file is ${buf.byteLength} bytes`)
  }
  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let t = 0; t < triCount; t++) {
    const base = 84 + t * 50
    for (let v = 0; v < 3; v++) {
      const o = base + 12 + v * 4
      const x = dv.getFloat32(o, true)
      const y = dv.getFloat32(o + 4, true)
      const z = dv.getFloat32(o + 8, true)
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (z < minZ) minZ = z
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      if (z > maxZ) maxZ = z
    }
  }
  return { triCount, bbox: { minX, maxX, minY, maxY, minZ, maxZ } }
}

export default async (page) => {
  await page.waitForSelector('canvas')
  await page.waitForFunction(() => !!(window.__bf && window.__bf.getState))
  await page.waitForTimeout(400)

  // ── Step 1: Import case.stl + gogo.stl via the hidden multi-file input ──
  const input = page.locator('input[type="file"][accept*=".stl"]')
  if ((await input.count()) === 0) throw new Error('No STL import input found')
  await input.first().setInputFiles([CASE_PATH, GOGO_PATH])

  // Wait until two mesh nodes exist (imports are async / manifold-based).
  await page.waitForFunction(() => {
    const s = window.__bf.getState()
    return Object.values(s.doc.nodes).filter((n) => n.type === 'shape' && n.kind === 'mesh').length >= 2
  }, { timeout: 20000 })
  await page.waitForTimeout(600)

  // ── Step 2: Assert 2 mesh nodes, side-by-side (non-overlapping), at z=0 ──
  const info = await page.evaluate(() => {
    const s = window.__bf.getState()
    const nodes = Object.values(s.doc.nodes).filter((n) => n.type === 'shape' && n.kind === 'mesh')
    return nodes.map((n) => {
      const asset = s.doc.assets[n.params.assetId]
      const bb = window.__bf.worldBBox(n.id)
      return {
        id: n.id,
        name: n.name,
        pos: n.transform.position,
        triCount: asset ? asset.indices.length / 3 : 0,
        bbox: { min: bb.min, max: bb.max },
      }
    })
  })
  if (info.length !== 2) throw new Error(`Expected 2 mesh nodes, got ${info.length}`)
  console.log('Imported mesh nodes:', info.map((n) => `${n.name} (${n.triCount} tris)`).join(', '))

  for (const n of info) {
    if (Math.abs(n.bbox.min[2]) > EPS) throw new Error(`${n.name} is not sitting on z=0 (min z = ${n.bbox.min[2]})`)
    if (n.triCount <= 0) throw new Error(`${n.name} has no triangles in its asset`)
  }

  // Non-overlapping on the workplane (allow touching).
  const [a, b] = info
  const overlapX = Math.min(a.bbox.max[0], b.bbox.max[0]) - Math.max(a.bbox.min[0], b.bbox.min[0]) > EPS
  const overlapY = Math.min(a.bbox.max[1], b.bbox.max[1]) - Math.max(a.bbox.min[1], b.bbox.min[1]) > EPS
  if (overlapX && overlapY) {
    throw new Error(`Meshes overlap on the workplane: ${a.name} vs ${b.name}`)
  }

  // ── Step 3: Select gogo, export Binary STL with "Selected only" ──
  const gogo = info.find((n) => n.name.toLowerCase() === 'gogo') || info[1]
  const caseNode = info.find((n) => n.name.toLowerCase() === 'case') || info[0]
  await page.evaluate((id) => window.__bf.getState().select([id]), gogo.id)
  await page.waitForTimeout(200)

  await page.getByRole('button', { name: 'Export' }).click()
  await page.waitForTimeout(200)

  // The export dropdown's "Selected only" checkbox.
  const selOnly = page.locator('div.bf-dropdown input[type="checkbox"]')
  if ((await selOnly.count()) === 0) throw new Error('Could not find "Selected only" checkbox in export menu')
  await selOnly.first().check()
  await page.waitForTimeout(100)

  const downloadPromise = page.waitForEvent('download')
  await page.locator('div.bf-dropdown button', { hasText: 'STL' }).first().click()
  const download = await downloadPromise
  const filePath = await download.path()
  if (!filePath) throw new Error('STL download path not available')

  const stlBuf = fs.readFileSync(filePath)
  const exported = binaryStlInfo(stlBuf.buffer.slice(stlBuf.byteOffset, stlBuf.byteOffset + stlBuf.byteLength))
  console.log(`Exported STL "${download.suggestedFilename()}": ${exported.triCount} tris`)

  if (exported.triCount !== gogo.triCount) {
    throw new Error(`Exported STL has ${exported.triCount} tris, expected ${gogo.triCount} (gogo's mesh tri count)`)
  }

  // ── Step 4: Set Shell on case (2 mm, open top) via the Inspector ──
  await page.evaluate((id) => window.__bf.getState().select([id]), caseNode.id)
  await page.waitForTimeout(300)

  const shellSection = page.locator('div[data-bf="shell"]')
  if ((await shellSection.count()) === 0) throw new Error('Shell inspector section not found')
  const hollow = page.locator('input[data-bf="shell-hollow"]')
  if ((await hollow.count()) === 0) throw new Error('Hollow checkbox not found')
  await hollow.check()
  await page.waitForTimeout(200)

  const thickness = page.locator('input[data-bf="shell-thickness"]')
  if ((await thickness.count()) === 0) throw new Error('Wall thickness input not found')
  await thickness.fill('2')
  await page.waitForTimeout(150)

  const openTop = page.locator('button[data-bf="shell-open-top"]')
  if ((await openTop.count()) === 0) throw new Error('Open Top button not found')
  await openTop.click()
  await page.waitForTimeout(300)

  const shellSpec = await page.evaluate((id) => {
    const s = window.__bf.getState()
    return s.doc.nodes[id]?.shell ?? null
  }, caseNode.id)
  if (!shellSpec) throw new Error(`case node has no shell after Inspector edits`)
  if (shellSpec.thickness !== 2) throw new Error(`Shell thickness is ${shellSpec.thickness}, expected 2`)
  if (shellSpec.open !== 'top') throw new Error(`Shell open is "${shellSpec.open}", expected "top"`)
  console.log(`Shell set on ${caseNode.name}:`, JSON.stringify(shellSpec))

  // ── Step 5: Reload → assert both nodes survive (IndexedDB autosave) ──
  await page.waitForTimeout(1200) // let the debounced autosave flush
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!(window.__bf && window.__bf.getState), { timeout: 20000 })

  const afterReload = await page.evaluate(() => {
    const s = window.__bf.getState()
    const nodes = Object.values(s.doc.nodes).filter((n) => n.type === 'shape' && n.kind === 'mesh')
    const byName = {}
    for (const n of nodes) byName[n.name.toLowerCase()] = { name: n.name, shell: n.shell ?? null }
    return { count: nodes.length, byName }
  })
  if (afterReload.count !== 2) {
    throw new Error(`After reload expected 2 mesh nodes, got ${afterReload.count}`)
  }
  const reCase = afterReload.byName[caseNode.name.toLowerCase()]
  if (!reCase) throw new Error(`case node lost after reload`)
  if (!reCase.shell || reCase.shell.open !== 'top' || reCase.shell.thickness !== 2) {
    throw new Error(`case shell lost after reload: ${JSON.stringify(reCase.shell)}`)
  }
  console.log('After reload: both nodes survive, case shell intact', JSON.stringify(reCase.shell))
}
