// 11 — export a filleted part: STL contains the filleted mesh, STEP is a real ISO-10303-21 file.
import fs from 'node:fs'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
export default async (page) => {
  await page.waitForSelector('canvas'); await page.waitForFunction(() => !!window.__bf)
  await page.getByRole('button', { name: 'Box' }).first().click(); await wait(400)
  await page.evaluate(() => { const s = window.__bf.getState(); s.updateNode(s.selection[0], { fillets: [{ id: 'f1', edges: { kind: 'all' }, radius: 3, style: 'round' }] }) })
  const grab = async (label) => {
    await page.getByRole('button', { name: /Export/ }).first().click(); await wait(200)
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.getByText(label, { exact: false }).first().click()])
    return fs.readFileSync(await dl.path())
  }
  const stl = await grab('STL')
  const tris = stl.readUInt32LE(80)
  if (stl.length !== 84 + 50 * tris) throw new Error(`bad binary STL (${stl.length} bytes, ${tris} tris)`)
  if (tris < 200) throw new Error(`STL looks unfilleted (${tris} triangles — a plain box has 12)`)
  console.log(`STL OK: ${tris} triangles`)
  const step = await grab('STEP')
  const head = step.slice(0, 13).toString()
  if (head !== 'ISO-10303-21;') throw new Error(`not a STEP file: ${JSON.stringify(head)}`)
  if (!/B_SPLINE|TOROIDAL_SURFACE|CYLINDRICAL_SURFACE/.test(step.toString())) throw new Error('STEP has no curved (fillet) surfaces')
  console.log(`STEP OK: ${step.length} bytes with curved fillet surfaces`)
}
