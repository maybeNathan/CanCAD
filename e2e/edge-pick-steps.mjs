// E2E steps: inject a fake B-rep API (box's 12 edges) and start the edge-pick
// tool so the viewport shows the world-space edge overlay with a selection.
import { injectFakeApi, placeAndSelectBox } from './fillet-steps.mjs'

export default async (page) => {
  await page.waitForTimeout(1200)
  // Fast edges (already resolved) so startEdgePick returns quickly.
  await injectFakeApi(page, { meshDelay: 50 })

  const nodeId = await placeAndSelectBox(page, [40, 40, 40])

  // Start the edge-pick tool on the box.
  await page.evaluate((id) => {
    return window.__bf.startEdgePick(id)
  }, nodeId)
  await page.waitForTimeout(400)

  // Verify the overlay is active, then programmatically select two edges
  // (indices 0 and 4) so the screenshot shows orange selected lines among the
  // grey base lines.
  const dbg = await page.evaluate(() => window.__bf.debugEdgePick())
  if (dbg && dbg.edges.length > 0) {
    await page.evaluate(() => {
      window.__bf.debugEdgePick([0, 4])
    })
    await page.waitForTimeout(300)
  }
}
