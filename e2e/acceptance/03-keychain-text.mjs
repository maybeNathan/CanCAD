// 03-keychain-text.mjs
// Add Box (50×20×3), Text ("HELLO", size 40×8×1.5, Z=3), cylinder hole (5×5×10) at one end.
// Group, then Export STL. Intercept download and validate.
export default async (page) => {
  await page.waitForSelector('canvas')
  await page.evaluate(() => new Promise(r => {
    const check = () => {
      if (window.__bf && window.__bf.getState) { r() }
      else setTimeout(check, 100)
    }
    check()
  }))

  // Helper: get the number input for a given label within a section header
  const getNumInput = async (sectionHeader, label) => {
    const section = page.locator(`.bf-section:has-text("${sectionHeader}")`)
    const field = section.locator('.bf-field').filter({ hasText: label })
    return field.locator('input[type="number"]')
  }

  const setSize = async (w, d, h) => {
    for (const [label, val] of [['W', w], ['D', d], ['H', h]]) {
      const input = await getNumInput('Size (mm)', label)
      await input.click()
      await input.fill(String(val))
      await input.press('Enter')
      await page.waitForTimeout(150)
    }
  }

  const setPos = async (x, y, z) => {
    for (const [label, val] of [['X', x], ['Y', y], ['Z', z]]) {
      const input = await getNumInput('Position (mm)', label)
      await input.click()
      await input.fill(String(val))
      await input.press('Enter')
      await page.waitForTimeout(150)
    }
  }

  const getState = () => page.evaluate(() => window.__bf.getState())

  // ── Step 1: Add Box 50×20×3 ──
  await page.getByRole('button', { name: 'Box' }).click()
  await page.waitForTimeout(300)

  let state = await getState()
  const boxId = state.doc.rootOrder[0]
  await setSize(50, 20, 3)
  await page.waitForTimeout(300)

  // ── Step 2: Add Text "HELLO" ──
  await page.getByRole('button', { name: 'Text' }).click()
  await page.waitForTimeout(300)

  state = await getState()
  const textId = state.doc.rootOrder[1]
  // Set text parameter via the Parameters section
  const textSection = page.locator('.bf-section:has-text("Parameters")')
  const textField = textSection.locator('.bf-field').filter({ hasText: 'Text' }).locator('input[type="text"]')
  await textField.click()
  await textField.fill('HELLO')
  await textField.press('Enter')
  await page.waitForTimeout(200)
  // Set size
  await setSize(40, 8, 1.5)
  // Position: Z=3 (on top of box), center X/Y
  await setPos(0, 0, 3)
  await page.waitForTimeout(300)

  // ── Step 3: Add cylinder hole (5×5×10) at one end ──
  await page.getByRole('button', { name: 'Cylinder' }).click()
  await page.waitForTimeout(300)

  state = await getState()
  const holeId = state.doc.rootOrder[2]
  await setSize(5, 5, 10)
  await setPos(20, 0, 0)
  await page.waitForTimeout(300)

  // Mark as hole (Inspector button)
  const holeNode = state.doc.nodes[holeId]
  await page.getByText(holeNode.name).first().click()
  await page.waitForTimeout(200)
  await page.getByRole('button', { name: 'Hole', exact: true }).click()
  await page.waitForTimeout(300)

  // ── Step 4: Select all, Group ──
  await page.keyboard.press('Control+a')
  await page.waitForTimeout(200)
  await page.getByRole('button', { name: 'Group (Ctrl+G)' }).click()
  await page.waitForTimeout(500)

  // ── Step 5: Export STL ──
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export' }).click()
  await page.waitForTimeout(200)
  await page.getByRole('button', { name: 'STL', exact: true }).click()
  const download = await downloadPromise
  await page.waitForTimeout(500)

  // ── Step 6: Validate STL file ──
  const filePath = await download.path()
  if (!filePath) throw new Error('Download path not available')

  const fs = await import('fs')
  const buf = fs.readFileSync(filePath)

  if (buf.length < 10240) {
    throw new Error(`STL file too small: ${buf.length} bytes (expected > 10240)`)
  }

  const triCount = buf.readUint32LE(80)
  const expectedLen = 84 + triCount * 50

  if (buf.length !== expectedLen) {
    throw new Error(`STL length mismatch: ${buf.length} vs expected ${expectedLen} (${triCount} triangles)`)
  }

  const header = buf.slice(0, 80).toString('utf-8').replace(/\0/g, '')
  if (!header.startsWith('boolforge') && !header.startsWith('Keychain') && !header.startsWith('bool')) {
    console.warn(`STL header starts with: "${header.slice(0, 20)}"`)
  }

  console.log(`STL: ${buf.length} bytes, ${triCount} triangles`)
}
