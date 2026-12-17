// E2E steps: place a Thread shape (M8 x 20 rod via default 8x8x20 size) and
// wait for the worker mesh, then assert the placed node is a thread.
export default async (page) => {
  await page.evaluate(() => window.__bf.placeNewShape('thread'))
  await page.waitForTimeout(2500)
  const info = await page.evaluate(() => {
    const s = window.__bf.getState()
    const id = s.doc.rootOrder[s.doc.rootOrder.length - 1]
    const n = s.doc.nodes[id]
    return { kind: n.kind, size: n.size ? [...n.size] : null }
  })
  if (info.kind !== 'thread') {
    throw new Error('last placed node is not a thread: ' + JSON.stringify(info))
  }
  console.log('thread placed:', JSON.stringify(info))
}