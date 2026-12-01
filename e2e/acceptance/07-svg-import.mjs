// 07 — SVG import: a filled square-with-hole SVG becomes an extruded mesh node with a real hole.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const svgText = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">
  <path fill="#000" fill-rule="evenodd" d="M0 0 H40 V40 H0 Z M10 10 V30 H30 V10 Z"/>
</svg>`

export default async (page) => {
  await page.waitForSelector('canvas')
  await page.waitForFunction(() => !!window.__bf)
  const svgPath = path.join(os.tmpdir(), `bf-accept-${process.pid}.svg`)
  fs.writeFileSync(svgPath, svgText)

  const input = page.locator('input[type="file"][accept*=".svg"]')
  if ((await input.count()) === 0) throw new Error('Import input does not accept .svg')
  await input.first().setInputFiles(svgPath)
  await page.waitForTimeout(1200)

  const info = await page.evaluate(() => {
    const s = window.__bf.getState()
    const n = Object.values(s.doc.nodes).find((x) => x.type === 'shape' && x.kind === 'mesh')
    if (!n) return null
    const asset = s.doc.assets[n.params.assetId]
    return { id: n.id, size: n.size, tris: asset ? asset.indices.length / 3 : 0 }
  })
  fs.unlinkSync(svgPath)
  if (!info) throw new Error('SVG import did not create a mesh node')
  // A square with a square hole extruded needs more than the 12 triangles of a plain box.
  if (info.tris <= 12) throw new Error(`imported SVG has no hole (only ${info.tris} triangles)`)
  if (!(info.size[0] > 0 && info.size[1] > 0 && info.size[2] > 0)) throw new Error(`bad size ${JSON.stringify(info.size)}`)
  console.log(`SVG import OK: ${info.tris} triangles, size ${info.size.map((v) => v.toFixed(1)).join('×')}`)
}
