// Perf check (SPEC §10): fps while the camera moves, buildings drawn, and memory, on a served repo.
// Usage: node scripts/perf.mjs <url>   e.g. http://127.0.0.1:7430/  (gitlands --serve <repo> --static dist)
// GPU=0 uses SwiftShader (software) instead of the real GPU.
import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";

const url = process.argv[2] ?? "http://127.0.0.1:7430/";
const gpuArgs = process.env.GPU === "0"
  ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
  : ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--disable-gpu-vsync", "--disable-frame-rate-limit"];
const browser = await chromium.launch({ headless: false, args: [...gpuArgs, "--enable-precise-memory-info", "--window-size=1920,1080"] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on("pageerror", (e) => console.log("[pageerror]", e.message));

const t0 = Date.now();
await page.goto(url);
await page.waitForFunction(() => window.__gitlands?.store.getState().worlds.length > 0, null, { timeout: 600_000, polling: 100 });
const tSnap = (Date.now() - t0) / 1000;
await page.waitForFunction(() => window.__gitlands.buildings.buildings > 0 || window.__gitlands.layout().worlds.size > 0 && document.querySelector(".labels .label"), null, { timeout: 600_000, polling: 100 });
const tMap = (Date.now() - t0) / 1000;
console.log(`snapshot in store: ${tSnap.toFixed(1)} s, map drawn: ${tMap.toFixed(1)} s`);
await page.waitForTimeout(3000);

const renderer = await page.evaluate(() => {
  const gl = window.__gitlands.three.gl.getContext();
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unknown";
});
console.log(`renderer: ${renderer}`);

/** Put the camera at `distance` over the map centre, then orbit for `ms` and time real rendered frames. */
async function measure(distance) {
  return page.evaluate(async ({ distance, ms }) => {
    const { rig, three } = window.__gitlands;
    Object.assign(rig, { anim: null, x: 0, z: 0, distance });
    rig.rotate(0); // clamps the pose and notifies listeners
    await new Promise((r) => setTimeout(r, 3000)); // let LOD and layout fill in
    const info = three.gl.info.render;
    const f0 = info.frame;
    const times = [];
    const start = performance.now();
    let last = start;
    const az0 = rig.azimuth;
    await new Promise((done) => {
      const tick = (now) => {
        times.push(now - last);
        last = now;
        rig.azimuth = az0 + ((now - start) / 1000) * 0.6; // ~34°/s orbit, frame-rate independent
        rig.rotate(0);
        if (now - start < ms) requestAnimationFrame(tick); else done();
      };
      requestAnimationFrame(tick);
    });
    const secs = (performance.now() - start) / 1000;
    times.sort((a, b) => a - b);
    return {
      distance: Math.round(rig.distance),
      fps: Math.round((info.frame - f0) / secs),
      p95ms: +times[Math.floor(times.length * 0.95)].toFixed(1),
      worstMs: +times[times.length - 1].toFixed(1),
      buildings: window.__gitlands.buildings.buildings,
      drawCalls: info.calls,
      triangles: info.triangles,
      heapMB: Math.round(performance.memory.usedJSHeapSize / 1e6),
    };
  }, { distance, ms: 5000 });
}

const maxD = await page.evaluate(() => window.__gitlands.rig.maxDistance);
const rows = [];
for (const k of [0.6, 0.4, 0.25, 0.15, 0.08]) rows.push(await measure(maxD * k));
console.table(rows);

// Memory across this browser's own processes (Windows only; other Chrome windows are not counted).
if (process.platform === "win32") {
  const cdp = await browser.newBrowserCDPSession();
  const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
  const ids = processInfo.map((p) => p.id).join(",");
  const ps = `Get-Process -Id ${ids} -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id) $([math]::Round($_.WorkingSet64/1MB))" }`;
  const ws = Object.fromEntries(execFileSync("powershell", ["-NoProfile", "-c", ps]).toString().trim().split(/\r?\n/).map((l) => l.split(" ").map(Number)));
  const byType = {};
  for (const p of processInfo) byType[p.type] = (byType[p.type] ?? 0) + (ws[p.id] ?? 0);
  const total = Object.values(byType).reduce((a, b) => a + b, 0);
  console.log(`browser working set: ${total} MB`, byType);
}
await browser.close();
