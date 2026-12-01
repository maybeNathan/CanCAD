// Headless screenshot + console capture for BoolForge.
// Usage: node scripts/shot.mjs [out.png] [url]   (optional: STEPS env = path to a .mjs exporting async (page)=>{})
import { chromium } from 'playwright';
const out = process.argv[2] || 'shots/latest.png';
const url = process.argv[3] || 'http://127.0.0.1:5173/';
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/home/nathan/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const logs = [];
page.on('console', m => logs.push(`[${m.type()}] ${m.text()}`));
page.on("pageerror", e => logs.push(`[pageerror] ${e.message}\n${(e.stack||"").split("\n").slice(1,4).join("\n")}`));
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForTimeout(800);
if (process.env.STEPS) { const mod = await import(process.env.STEPS); await mod.default(page); }
await page.screenshot({ path: out });
console.log(logs.join('\n'));
console.log('saved', out);
await browser.close();
