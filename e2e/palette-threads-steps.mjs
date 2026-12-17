// E2E steps: verify the ShapeLibrary palette renders a Thread tile.
// DOM-asserts via aria-label; leaves the app in default state for the shot.
export default async (page) => {
  await page.waitForTimeout(1000)
  const info = await page.evaluate(() => {
    const tiles = [...document.querySelectorAll('.bf-shape-tile')].map(b => b.getAttribute('aria-label') || b.textContent.trim())
    const headers = [...document.querySelectorAll('.bf-section-header')].map(h => h.textContent.trim())
    return { headers, tiles }
  })
  const hasThread = info.tiles.some(t => /thread/i.test(t))
  if (!hasThread) {
    throw new Error('no Thread tile in shape palette. tiles=' + JSON.stringify(info.tiles))
  }
  console.log('palette thread tile OK; sections=' + JSON.stringify(info.headers) + '; tileCount=' + info.tiles.length)
}
