// 17 — single-shape handles: height drag direction (up = taller), lift cone raises the part,
// rotation grips sit away from the height/lift handles and each one actually rotates
// (rx / ry used to do nothing: the angle was measured as atan2(y, x) for every axis).
export default async (page) => {
  await page.waitForFunction(() => window.__bf?.viewportScene && window.__bf.getState)
  await page.getByText('Box', { exact: true }).first().click()
  await page.waitForTimeout(1200)
  const expect = (c, m) => { if (!c) throw new Error(m) }
  const r = await page.evaluate(() => { const r = window.__bf.viewportScene.controls.domElement.getBoundingClientRect(); return { x: r.left, y: r.top } })
  const node = () => page.evaluate(() => { const n = Object.values(window.__bf.getState().doc.nodes)[0]; return { size: n.size, rot: n.transform.rotation, pos: n.transform.position } })
  const handles = () => page.evaluate(() => window.__bf.debugHandles())
  const drag = async (kind, dx, dy) => {
    await page.evaluate(() => { const st = window.__bf.getState(); st.select([st.doc.rootOrder[0]]) })
    await page.waitForTimeout(200)
    const hd = (await handles()).find((h) => h.kind === kind)
    expect(hd, `handle ${kind} missing`)
    const x = r.x + hd.x, y = r.y + hd.y
    await page.mouse.move(x, y); await page.mouse.down()
    for (let i = 1; i <= 10; i++) await page.mouse.move(x + (dx * i) / 10, y + (dy * i) / 10)
    await page.mouse.up(); await page.waitForTimeout(300)
    const after = await node()
    await page.keyboard.press('Control+z'); await page.waitForTimeout(200)
    return after
  }

  // spacing: rotation grips and lift are well clear of the height handle
  const hs = await handles()
  const at = (k) => hs.find((h) => h.kind === k)
  for (const k of ['lift', 'rz', 'rx', 'ry']) {
    const d = Math.hypot(at(k).x - at('h').x, at(k).y - at('h').y)
    console.log(`${k} is ${d.toFixed(0)} px from the height handle`)
    expect(d >= 24, `${k} too close to the height handle (${d.toFixed(0)} px)`)
  }

  const up = await drag('h', 0, -40)
  const down = await drag('h', 0, 40)
  console.log('height: drag up →', up.size[2], ' drag down →', down.size[2])
  expect(up.size[2] > 20 && up.size[2] < 60, `drag up should grow H moderately, got ${up.size[2]}`)
  expect(down.size[2] < 20, `drag down should shrink H, got ${down.size[2]}`)

  const lift = await drag('lift', 0, -30)
  console.log('lift: z →', lift.pos[2])
  expect(lift.pos[2] > 1, 'lift should raise the part')

  for (const [k, idx] of [['rz', 2], ['rx', 0], ['ry', 1]]) {
    const a = await drag(k, 60, 60), b = await drag(k, -60, -60)
    console.log(`${k}: ${a.rot[idx]}° / ${b.rot[idx]}°`)
    expect(a.rot[idx] !== 0 || b.rot[idx] !== 0, `${k} drag did not rotate`)
    expect(Math.sign(a.rot[idx]) !== Math.sign(b.rot[idx]), `${k}: opposite drags should rotate opposite ways`)
  }
  console.log('PASS: handles spaced out, height/lift/rotation drags correct')
}
