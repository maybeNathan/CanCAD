// E2E steps: named version history on the designs dashboard (roadmap §6).
// Also exercises the designExists IndexedDB fix: the saved design must appear
// as a card after autosave.
export default async (page) => {
  page.on('dialog', (d) => { void d.accept() })
  await page.waitForTimeout(1500)

  // Add a box so the doc changes and debounced autosave fires.
  await page.getByRole('button', { name: 'Box' }).click()
  await page.waitForTimeout(1800) // autosave debounce 800 ms + IDB write

  // Open the designs dashboard.
  await page.evaluate(() => window.__bf.openDashboard())
  await page.waitForTimeout(1200)

  // The saved design must appear as a card (designExists IDB fix).
  const card = page.locator('.bf-design-card').first()
  if ((await card.count()) === 0) {
    throw new Error('no design card on dashboard — autosave listing broken?')
  }

  // Open the versions panel.
  await card.getByRole('button', { name: 'Versions' }).click()
  await page.waitForTimeout(400)

  // Snapshot #1
  await page.locator('[data-bf="version-name-input"]').fill('first milestone')
  await page.locator('[data-bf="version-snapshot"]').click()
  await page.waitForTimeout(700)

  // Snapshot #2
  await page.locator('[data-bf="version-name-input"]').fill('draft two')
  await page.locator('[data-bf="version-snapshot"]').click()
  await page.waitForTimeout(700)

  let rows = page.locator('[data-bf="version-row"]')
  if ((await rows.count()) !== 2) {
    throw new Error(`expected 2 version rows, got ${await rows.count()}`)
  }

  // Delete the newer one (confirm auto-accepted above).
  await rows.nth(0).getByRole('button', { name: 'Delete' }).click()
  await page.waitForTimeout(700)
  rows = page.locator('[data-bf="version-row"]')
  if ((await rows.count()) !== 1) {
    throw new Error(`expected 1 version row after delete, got ${await rows.count()}`)
  }

  const text = await rows.first().innerText()
  if (!text.includes('first milestone')) {
    throw new Error('remaining row is not "first milestone": ' + text)
  }
}