// 06-examples-and-save.mjs
// Open Examples → Desk Organizer Tray, assert nodes loaded, Save, assert .json download with version 2.
export default async (page) => {
  await page.waitForSelector('canvas')
  await page.evaluate(() => new Promise(r => {
    const check = () => {
      if (window.__bf && window.__bf.getState) { r() }
      else setTimeout(check, 100)
    }
    check()
  }))

  // ── Step 1: Open Examples → Desk Organizer Tray ──
  await page.getByRole('button', { name: 'Open' }).click()
  await page.waitForTimeout(300)

  // Click "Desk Organizer Tray" from the examples submenu
  const exampleBtn = page.getByRole('button', { name: 'Desk Organizer Tray' })
  if (await exampleBtn.count() === 0) {
    const altBtn = page.getByRole('button', { name: /Desk Organizer/ })
    if (await altBtn.count() === 0) {
      throw new Error('Could not find "Desk Organizer Tray" example in the Open menu')
    }
    await altBtn.click()
  } else {
    await exampleBtn.click()
  }
  await page.waitForTimeout(1000)

  // ── Step 2: Assert nodes loaded ──
  const state = await page.evaluate(() => window.__bf.getState())
  const root = state.doc.rootOrder
  if (root.length === 0) throw new Error('No nodes loaded from example')

  const totalNodes = root.length + root.reduce((sum, id) => {
    const n = state.doc.nodes[id]
    if (n && n.type === 'group') return sum + n.children.length
    return sum
  }, 0)

  if (totalNodes < 4) throw new Error(`Example loaded only ${totalNodes} nodes, expected ≥ 4`)
  console.log('Example loaded:', totalNodes, 'nodes')

  // ── Step 3: Save (trigger download) ──
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save' }).click()
  const download = await downloadPromise
  await page.waitForTimeout(500)

  // ── Step 4: Validate saved JSON ──
  const filePath = await download.path()
  if (!filePath) throw new Error('Download path not available')

  const fs = await import('fs')
  const content = fs.readFileSync(filePath, 'utf-8')
  const parsed = JSON.parse(content)

  if (parsed.version !== 2) {
    throw new Error(`Saved JSON version is ${parsed.version}, expected 2`)
  }

  console.log('Saved JSON: version', parsed.version, 'nodes:', parsed.rootOrder.length)
}
