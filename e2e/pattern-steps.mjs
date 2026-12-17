// E2E steps: circular pattern — box at [30,0,0], pattern 6 copies around the
// origin via the Inspector Pattern section, end in home view for the screenshot.
export default async (page) => {
  await page.getByRole('button', { name: 'Box' }).waitFor({ timeout: 15000 })
  await page.getByRole('button', { name: 'Box' }).click()
  await page.waitForTimeout(500)

  // Move the box to (30, 0, 0) and keep it selected.
  await page.evaluate(() => {
    const s = window.__bf.getState()
    const box = Object.values(s.doc.nodes).find((n) => n.kind === 'box')
    s.updateNode(box.id, { transform: { ...box.transform, position: [30, 0, 0] } })
    s.select([box.id])
  })
  await page.waitForTimeout(300)

  // Inspector → Pattern: circular, n=6, apply.
  await page.locator('[data-pat="circular"]').click()
  await page.waitForTimeout(150)
  await page.locator('[data-pat="count"]').fill('6')
  await page.waitForTimeout(150)
  await page.locator('[data-pat="apply"]').click()
  await page.waitForTimeout(600)

  // Assert: 6 nodes total (count includes the original: 1 + 5 copies), ring around the origin.
  const n = await page.evaluate(() => Object.keys(window.__bf.getState().doc.nodes).length)
  if (n !== 6) throw new Error(`expected 6 nodes after circular pattern, got ${n}`)

  await page.evaluate(() => window.__bf.setView?.('home'))
  await page.waitForTimeout(400)
}
