// Playwright verification for the B-rep spike page.
// Serves dist/ on 5190, loads /brep-spike.html, polls window.__spike.done
// (up to 60 s), captures window.__spike.report, and saves shots/brep-spike.png.

import { chromium } from 'playwright'
import { createServer } from 'http'
import { readFile } from 'fs/promises'
import { extname, join } from 'path'
import path from 'path'

const DIST = path.join(import.meta.dirname, 'dist')
const PORT = 5190

const MIME = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.map': 'application/json',
}

async function serveDist() {
  const server = createServer(async (req, res) => {
    let url = req.url ?? '/'
    if (url === '/') url = '/index.html'
    const filePath = join(DIST, url)
    try {
      const data = await readFile(filePath)
      res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream' })
      res.end(data)
    } catch {
      res.writeHead(404)
      res.end('not found')
    }
  })
  await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve))
  return server
}

const server = await serveDist()
console.log(`Serving ${DIST} on http://127.0.0.1:${PORT}`)

const browser = await chromium.launch({
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--use-angle=swiftshader'],
})
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })

const logs = []
page.on('console', (msg) => logs.push(`[${msg.type()}] ${msg.text()}`))
page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message}`))

try {
  await page.goto(`http://127.0.0.1:${PORT}/brep-spike.html`, { waitUntil: 'domcontentloaded', timeout: 30000 })
  console.log('Page loaded, polling window.__spike.done (60 s)…')

  await page.waitForFunction(
    () => window.__spike?.done === true,
    { timeout: 60000 },
  )
  console.log('window.__spike.done = true')

  // Give three.js a moment to render frames.
  await page.waitForTimeout(800)

  const report = await page.evaluate(() => window.__spike.report)
  console.log('\n=== SPIKE REPORT ===')
  console.log(JSON.stringify(report, null, 2))

  await page.screenshot({ path: path.join(import.meta.dirname, 'shots', 'brep-spike.png'), fullPage: true })
  console.log('\nScreenshot saved to shots/brep-spike.png')

  if (report?.checks) {
    const failed = Object.entries(report.checks).filter(([, v]) => v !== true)
    if (failed.length === 0) console.log('ALL CHECKS PASS')
    else {
      console.log('FAILED CHECKS:')
      for (const [k, v] of failed) console.log(`  ${k}: ${v}`)
    }
  }
} catch (err) {
  console.error('\nVERIFICATION FAILED:', err.message)
  const done = await page.evaluate(() => window.__spike ?? null).catch(() => null)
  console.log('window.__spike state:', JSON.stringify(done))
  if (logs.length) {
    console.log('\n=== PAGE LOGS ===')
    for (const l of logs) console.log(l)
  }
  await page.screenshot({ path: path.join(import.meta.dirname, 'shots', 'brep-spike-error.png'), fullPage: true }).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
  server.close()
}
