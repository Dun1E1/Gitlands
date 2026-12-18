// Dev helper: open the web build in headless Chromium and evaluate JS against window.__gitlands (as `g`).
// Usage: node scripts/inspect.mjs "http://localhost:1420/?api=http://127.0.0.1:7420" "return g.labels()"  [SHOT=out.jpg WAIT=ms]
import { chromium } from '@playwright/test';
const url = process.argv[2];
const expr = process.argv[3];
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('[error]', m.text()); });
await page.goto(url);
await page.waitForTimeout(Number(process.env.WAIT ?? 4000));
console.log(await page.evaluate(`(async () => { const g = window.__gitlands; ${expr} })()`));
if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, type: 'jpeg', quality: 70 });
await browser.close();
