// E2E steps: inject a fake B-rep API and drive the fillet UI.
// Shared helpers live here so both fillet-ui.png and edge-pick.png can reuse them.

// 12 edges of a box sized [w,d,h] sitting at origin with z ∈ [0,h] (local frame).
function boxEdges(w, d, h) {
  const x0 = -w / 2, x1 = w / 2, y0 = -d / 2, y1 = d / 2
  const z0 = 0, z1 = h
  const mk = (a, b) => {
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2]
    const len = Math.hypot(dx, dy, dz) || 1
    return { a, b, mid, dir: [dx / len, dy / len, dz / len] }
  }
  const corners = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], // bottom
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], // top
  ]
  const pairs = [
    [0, 1], [1, 2], [2, 3], [3, 0], // bottom ring
    [4, 5], [5, 6], [6, 7], [7, 4], // top ring
    [0, 4], [1, 5], [2, 6], [3, 7], // verticals
  ]
  return pairs.map(([i, j], idx) => {
    const e = mk(corners[i], corners[j])
    return { index: idx, a: e.a, b: e.b, mid: e.mid, ref: { mid: e.mid, dir: e.dir } }
  })
}

// Inject the fake B-rep API via window.__bf.setBrepApi (bound to the app module).
async function injectFakeApi(page, opts = {}) {
  const meshDelay = opts.meshDelay ?? 40
  const edges = opts.edges ?? boxEdges(40, 40, 40)
  await page.evaluate((cfg) => {
    const { meshDelay, edges } = cfg
    window.__bf.setBrepApi({
      supported: () => ({ ok: true }),
      mesh: () => new Promise((res) =>
        setTimeout(() => res({
          name: 'fake-filleted',
          positions: [0,0,0,1,0,0,1,1,0,0,1,0,0,0,1,1,0,1,1,1,1,0,1,1],
          indices: [0,1,2,0,2,3,4,6,5,4,7,6,0,4,5,0,5,1,1,5,6,1,6,2,2,6,7,2,7,3,3,7,4,3,4,0],
        }), meshDelay),
      ),
      edges: async () => edges,
      step: async () => new Uint8Array([0x53, 0x54, 0x45, 0x50]),
    })
  }, { meshDelay, edges })
}

// Place a single box and select it (returns its node id).
async function placeAndSelectBox(page, size = [40, 40, 40]) {
  await page.getByRole('button', { name: 'Box' }).click()
  await page.waitForTimeout(300)
  await page.evaluate((sz) => {
    const s = window.__bf.getState()
    const id = s.doc.rootOrder[0]
    s.updateNode(id, { size: sz })
    s.select([id])
  }, size)
  await page.waitForTimeout(300)
  return page.evaluate(() => window.__bf.getState().doc.rootOrder[0])
}

export { injectFakeApi, placeAndSelectBox, boxEdges }

// Default: show the Inspector FILLETS section with existing fillets listed and
// a "computing fillets…" indicator (the fake mesh resolves after meshDelay ms,
// so we capture shortly after adding a fillet).
export default async (page) => {
  await page.waitForTimeout(1200)
  await injectFakeApi(page, { meshDelay: 2500 }) // long enough to catch "computing"

  const nodeId = await placeAndSelectBox(page, [40, 40, 40])

  // Add one fillet feature. The viewport sync evaluates the node, which calls
  // requestBrepMesh → pending=1 → Inspector shows "computing fillets…".
  await page.evaluate((id) => {
    const s = window.__bf.getState()
    s.updateNode(id, { fillets: [
      { id: 'f_ui_1', edges: { kind: 'all' }, radius: 2, style: 'round' },
      { id: 'f_ui_2', edges: { kind: 'top' }, radius: 1, style: 'chamfer' },
    ]})
  }, nodeId)

  // Wait just long enough for the mesh request to start (pending>0) but not finish.
  await page.waitForTimeout(400)

  // Scroll the Inspector panel (the one containing the FILLETS section) to the
  // bottom so the section is visible.
  await page.evaluate(() => {
    const panels = [...document.querySelectorAll('.bf-panel')]
    const inspector = panels.find((p) => p.querySelector('[data-bf="fillets"]'))
    if (inspector) inspector.scrollTop = inspector.scrollHeight
  })
  await page.waitForTimeout(200)
}
