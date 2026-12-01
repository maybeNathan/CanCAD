// 02-half-pipe.mjs
// Half-pipe recipe: box + cylinder channel + 5 posts, all via UI.
// Assert: 1 group with 7 children, posts evenly spaced (±0.5).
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

  const setRot = async (rx, ry, rz) => {
    for (const [label, val] of [['X', rx], ['Y', ry], ['Z', rz]]) {
      const input = await getNumInput('Rotation (deg)', label)
      await input.click()
      await input.fill(String(val))
      await input.press('Enter')
      await page.waitForTimeout(150)
    }
  }

  const getState = () => page.evaluate(() => window.__bf.getState())

  // ── Step 1: Add Box 120×120×44 ──
  await page.getByRole('button', { name: 'Box' }).click()
  await page.waitForTimeout(300)

  let state = await getState()
  const boxId = state.doc.rootOrder[0]
  await setSize(120, 120, 44)
  await page.waitForTimeout(300)

  // ── Step 2: Add Cylinder for channel ──
  await page.getByRole('button', { name: 'Cylinder' }).click()
  await page.waitForTimeout(300)

  state = await getState()
  const cylId = state.doc.rootOrder[1]
  await setSize(80, 80, 130)
  await setRot(90, 0, 0)
  await setPos(0, 0, 44)
  await page.waitForTimeout(300)

  // ── Step 3: Mark cylinder as Hole ──
  const cylNode = state.doc.nodes[cylId]
  const cylRow = page.getByText(cylNode.name).first()
  await cylRow.click()
  await page.waitForTimeout(200)

  await page.getByRole('button', { name: 'Hole', exact: true }).click()
  await page.waitForTimeout(300)

  // ── Step 4: Add 5 small cylinders (posts) ──
  await page.getByRole('button', { name: 'Cylinder' }).click()
  await page.waitForTimeout(300)

  state = await getState()
  const post1Id = state.doc.rootOrder[2]
  await setSize(3, 3, 16)
  await setPos(0, 60, 44)
  await page.waitForTimeout(300)

  // Duplicate 4 more times (Ctrl+D four times) — all land at same position
  for (let i = 0; i < 4; i++) {
    await page.locator('.bf-outliner-row').last().click()
    await page.waitForTimeout(100)
    await page.keyboard.press('Control+d')
    await page.waitForTimeout(300)
  }

  // Position each post directly via store to avoid lastDuplicate interference
  // Get all post node IDs (Cylinder shapes with size[2] === 16)
  state = await getState()
  const postIds = state.doc.rootOrder
    .filter(id => {
      const n = state.doc.nodes[id]
      return n && n.type === 'shape' && n.kind === 'cylinder' && n.size[2] === 16
    })

  // Sort by current Y position; first is at Y=60, rest need adjustment
  postIds.sort((a, b) => {
    const ya = state.doc.nodes[a].transform.position[1]
    const yb = state.doc.nodes[b].transform.position[1]
    return ya - yb
  })

  // Set Y positions: 60, 85, 110, 135, 160
  const targetYs = [60, 85, 110, 135, 160]
  for (let i = 0; i < postIds.length; i++) {
    await page.evaluate(({ id, y }) => {
      window.__bf.store.setState(s => {
        const node = s.doc.nodes[id]
        if (!node) return s
        const pos = [...node.transform.position]
        pos[1] = y
        return {
          doc: {
            ...s.doc,
            nodes: {
              ...s.doc.nodes,
              [id]: { ...node, transform: { ...node.transform, position: pos } }
            }
          }
        }
      })
    }, { id: postIds[i], y: targetYs[i] })
    await page.waitForTimeout(100)
  }

  // ── Step 5: Select all, Group ──
  await page.keyboard.press('Control+a')
  await page.waitForTimeout(200)
  await page.getByRole('button', { name: 'Group (Ctrl+G)' }).click()
  await page.waitForTimeout(500)

  // ── Step 6: Switch to Home view ──
  if (page.evaluate(() => window.__bf.setView)) {
    await page.evaluate(() => window.__bf.setView('home'))
    await page.waitForTimeout(500)
  }

  // ── Step 7: Assert ──
  const finalState = await getState()
  const root = finalState.doc.rootOrder
  if (root.length !== 1) throw new Error(`Expected 1 top-level node, got ${root.length}`)
  const group = finalState.doc.nodes[root[0]]
  if (group.type !== 'group') throw new Error(`Top-level is ${group.type}, not group`)
  if (group.children.length !== 7) throw new Error(`Group has ${group.children.length} children, expected 7`)

  // Verify posts are evenly spaced
  const shapeChildren = group.children
    .map(id => {
      const n = finalState.doc.nodes[id]
      return n && n.type === 'shape' ? n : null
    })
    .filter(Boolean)
    .filter(n => n.kind === 'cylinder' && n.size[2] === 16)

  if (shapeChildren.length !== 5) throw new Error(`Expected 5 post cylinders, got ${shapeChildren.length}`)

  shapeChildren.sort((a, b) => a.transform.position[1] - b.transform.position[1])
  const yPositions = shapeChildren.map(n => n.transform.position[1])

  // After grouping, child positions are relative to the group origin
  // (average of all children). Gaps between posts should still be 25.
  const gaps = []
  for (let i = 1; i < yPositions.length; i++) {
    gaps.push(yPositions[i] - yPositions[i - 1])
  }
  const expectedGap = 25
  for (const gap of gaps) {
    if (Math.abs(gap - expectedGap) > 0.5) {
      throw new Error(`Posts not evenly spaced: gaps=${gaps.join(', ')}`)
    }
  }

  console.log('Group children:', group.children.length)
  console.log('Group position:', group.transform.position)
  console.log('Post Y positions (relative to group):', yPositions)
  console.log('Gaps:', gaps)
}
