// E2E steps for panels screenshot verification.
export default async (page) => {
  await page.waitForTimeout(1500)

  // Click Box tile to add a box
  await page.getByRole('button', { name: 'Box' }).click()
  await page.waitForTimeout(300)

  // Click Cylinder tile to add a cylinder
  await page.getByRole('button', { name: 'Cylinder' }).click()
  await page.waitForTimeout(500)

  // Select the cylinder in the outliner (second item)
  const outlinerItems = page.locator('.bf-outliner-row')
  await outlinerItems.nth(1).click()
  await page.waitForTimeout(300)

  // Edit the W size input to 40
  const wInputs = page.locator('.bf-field').filter({ hasText: 'W' }).locator('input[type="number"]')
  await wInputs.first().click()
  await wInputs.first().fill('40')
  await wInputs.first().press('Enter')
  await page.waitForTimeout(300)

  // Click the Hole toggle in the inspector
  const holeBtn = page.locator('.bf-solid-hole button').filter({ hasText: 'Hole' })
  await holeBtn.click()
  await page.waitForTimeout(300)
}
