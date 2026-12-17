// E2E steps: place a Threaded Hole (default 20x20x10 block, M10 internal
// thread) via placeNewShape, wait for the worker mesh, assert the node.
export default async (page) => {
  await page.evaluate(() => window.__bf.placeNewShape('threadedHole'))
  await page.waitForTimeout(3500)
  const info = await page.evaluate(() => {
    const s = window.__bf.getState()
    const id = s.doc.rootOrder[s.doc.rootOrder.length - 1]
    const n = s.doc.nodes[id]
    return { kind: n.kind, size: n.size ? [...n.size] : null }
  })
  if (info.kind !== 'threadedHole') {
    throw new Error('last placed node is not a threadedHole: ' + JSON.stringify(info))
  }
  console.log('threadedHole placed:', JSON.stringify(info))
}