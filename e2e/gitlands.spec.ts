/**
 * End-to-end checks from SPEC §10 against the HTTP serve mode on a scratch copy of the sketch
 * fixture (A/B/notes.md, A/C/E/e.ts, A/C/D/F/f.ts).
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_GITHUB_PORT, E2E_PORT, E2E_REPO } from "./env";

type Label = { text: string; path: string; cls: string };

test("VS Code sidebar is the full app, in a narrow column", async ({ page, baseURL }) => {
  const url = `${baseURL}/?api=http://127.0.0.1:${E2E_PORT}&host=vscode&view=sidebar`;
  await page.setContent(`<iframe width="300" height="650" src="${url}"></iframe>`);
  const map = page.frameLocator("iframe");
  await expect(map.locator(".stage canvas").first()).toBeVisible({ timeout: 20000 });
  await expect(map.locator(".sidebar-map")).toHaveJSProperty("scrollWidth", 300);
  // Everything the big map has, and all of it within the column.
  await expect(map.locator(".minimap")).toBeVisible();
  await expect(map.getByTestId("timeline-slider")).toBeVisible();
  const buttons = map.locator(".topbar button");
  expect(await buttons.count()).toBeGreaterThanOrEqual(12);
  for (const b of await map.locator(".toolbar button, .timeline button, .timeline input").all()) {
    const box = (await b.boundingBox())!;
    const frame = (await page.locator("iframe").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(frame.x);
    expect(box.x + box.width).toBeLessThanOrEqual(frame.x + 302);
  }
  // The folder tree opens over the map, and leaves once a file is picked.
  await expect(map.getByTestId("file-tree")).toHaveCount(0);
  await map.getByTestId("toggle-tree").click();
  await map.getByTestId("file-tree").locator('[data-path="A"]').click();
  await map.getByTestId("file-tree").locator('[data-path="A/B"]').click();
  await map.getByTestId("file-tree").locator('[data-path="A/B/notes.md"]').click();
  await expect(map.getByTestId("file-tree")).toHaveCount(0);
  await expect(map.getByTestId("side-panel")).toContainText("notes.md");
  await map.getByTestId("open-search").click();
  await map.locator(".search input").fill("e.ts");
  await map.locator(".search input").press("Enter");
  await expect(map.getByTestId("side-panel")).toContainText("e.ts");
});

test("a folder of projects opens as an archipelago, one island per folder", async ({ page }) => {
  const group = join(E2E_REPO, "..", "projects");
  rmSync(group, { recursive: true, force: true });
  // e1 is empty, e2 is a repository, e3 has files but no Git.
  for (const d of ["e1", "e2/src", "e3/docs"]) mkdirSync(join(group, d), { recursive: true });
  writeFileSync(join(group, "e2", "src", "main.ts"), "export const a = 1;\n");
  writeFileSync(join(group, "e3", "docs", "plan.md"), "# Plan\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: join(group, "e2") });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-qm", "start");
  const state = () =>
    page.evaluate(() => {
      const s = (window as any).__gitlands.store.getState();
      return { main: s.worlds.find((w: any) => w.kind === "main")?.label, all: s.worlds.map((w: any) => w.label).sort(), loading: s.loading, error: s.error, on: s.archipelago };
    });
  await openApp(page);
  await page.evaluate((p) => (window as any).__gitlands.store.getState().openRepo(p), group);
  await expect.poll(state).toEqual({ main: "e2", all: ["e1", "e2", "e3"], loading: null, error: null, on: true });
  await settled(page);
  for (const name of ["e1", "e2", "e3"]) await expect(page.locator(".labels .label.title", { hasText: name })).toBeVisible();

  // Click a folder without Git: it becomes the active island, where it stands.
  const before = await page.evaluate(() => (window as any).__gitlands.store.getState().worlds.map((w: any) => [w.label, w.offset]));
  await page.locator(".labels .label.title", { hasText: "e3" }).click();
  await expect.poll(async () => (await state()).main).toBe("e3");
  expect(await page.evaluate(() => (window as any).__gitlands.store.getState().worlds.map((w: any) => [w.label, w.offset]))).toEqual(before);
  await expect(page.locator(".branch")).toHaveText("📁 no Git");
  await page.getByTestId("file-tree").locator('[data-path="docs"]').click();
  await expect(page.getByTestId("file-tree")).toContainText("plan.md");

  // The toggle leaves only the active island; again brings the others back.
  await page.getByTestId("toggle-archipelago").click();
  await expect.poll(async () => (await state()).all).toEqual(["e3"]);
  await page.getByTestId("toggle-archipelago").click();
  await expect.poll(state).toEqual({ main: "e3", all: ["e1", "e2", "e3"], loading: null, error: null, on: true });

  // The empty one is an island too, and the repository still has its Git side after coming back.
  await page.evaluate(() => {
    const s = (window as any).__gitlands.store.getState();
    s.activateIsland(s.worlds.find((w: any) => w.label === "e1").id);
    const t = (window as any).__gitlands.store.getState();
    t.activateIsland(t.worlds.find((w: any) => w.label === "e2").id);
  });
  await expect(page.locator(".branch")).toHaveText("⎇ main");
  await expect.poll(() => page.evaluate(() => (window as any).__gitlands.store.getState().timeline.length)).toBe(1);
  expect((await state()).error).toBeNull();
});

async function openApp(page: Page) {
  await page.goto(`/?api=http://127.0.0.1:${E2E_PORT}`);
  await page.waitForFunction(() => {
    const g = (window as any).__gitlands;
    return g && g.store.getState().worlds.length > 0 && g.labels().length > 0;
  });
  // Dismiss the first-run card if it is still there.
  const welcome = page.getByRole("dialog", { name: "Welcome" });
  if (await welcome.isVisible().catch(() => false)) await welcome.getByRole("button").click();
}

const labels = (page: Page) => page.evaluate(() => (window as any).__gitlands.labels() as Label[]);
const labelPaths = async (page: Page) => (await labels(page)).map((l) => l.path);
const idOf = (page: Page, path: string) =>
  page.evaluate((p) => {
    const w = (window as any).__gitlands.store.getState().worlds[0];
    return (Object.values(w.snapshot.nodes) as any[]).find((n) => n.path === p)?.id as string;
  }, path);
/**
 * Camera at rest and no view/layout change for a few frames (labels stopped moving).
 * On timeout, the error says what kept changing (camera, layout, canvas size, …).
 */
async function settled(page: Page) {
  type Probe = { ok: boolean; changed: Record<string, [unknown, unknown]> };
  const seen: Probe[] = [];
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const p: Probe = await page.evaluate(
      () =>
        new Promise<Probe>((resolve) => {
          const g = (window as any).__gitlands;
          const canvas = document.querySelector("canvas");
          const read = () => ({
            view: g.viewState.version,
            animating: g.rig.animating,
            rig: g.rig.version,
            pose: [g.rig.x, g.rig.z, g.rig.distance, g.rig.azimuth].map((n: number) => +n.toFixed(3)).join(","),
            rigSize: `${g.rig.width}x${g.rig.height}`,
            layoutTick: g.store.getState().layoutTick,
            canvas: canvas ? `${canvas.clientWidth}x${canvas.clientHeight}` : "none",
            topbar: (document.querySelector(".topbar") as HTMLElement | null)?.offsetHeight,
            focus: g.viewState.focusKey,
            loading: g.store.getState().loading,
          });
          // Count what drives layout work during the window: store actions and layout-worker replies.
          const calls: Record<string, number> = {};
          const count = (k: string) => (calls[k] = (calls[k] ?? 0) + 1);
          const st = g.store.getState();
          const wrapped: Record<string, unknown> = {};
          for (const name of ["rescan", "refreshStatus", "loadHistory", "openRepo", "flyTo", "select"]) {
            const orig = st[name];
            wrapped[name] = (...args: unknown[]) => {
              count(name);
              return orig(...args);
            };
          }
          g.store.setState(wrapped);
          const worker: Worker | undefined = (g.layout() as any).worker;
          const onMsg = (e: MessageEvent) => count(`worker:${e.data?.type}${e.data?.reset ? ":reset" : ""}${e.data?.reqId != null ? ":reply" : ""}`);
          worker?.addEventListener("message", onMsg);
          const post = worker?.postMessage.bind(worker);
          if (worker && post) worker.postMessage = (m: any) => (count(`toWorker:${m?.type}`), post(m));
          const fetch0 = window.fetch;
          window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input instanceof Request ? input.url : input);
            const cmd = url.split("/api/")[1]?.split("?")[0] ?? url;
            count(`api:${cmd}`);
            const res = await fetch0(input, init);
            if (cmd === "events")
              res
                .clone()
                .json()
                .then((body: { events?: { type: string }[] }) => body.events?.forEach((e) => count(`event:${e.type}`)))
                .catch(() => {});
            return res;
          }) as typeof fetch;
          const a = read();
          setTimeout(() => {
            const b = read();
            window.fetch = fetch0;
            worker?.removeEventListener("message", onMsg);
            if (worker && post) worker.postMessage = post;
            g.store.setState(Object.fromEntries(Object.keys(wrapped).map((k) => [k, st[k]])));
            const changed: Record<string, [unknown, unknown]> = {};
            for (const k of Object.keys(a) as (keyof typeof a)[]) if (a[k] !== b[k]) changed[k] = [a[k], b[k]];
            if (Object.keys(calls).length) changed.calls = [calls, null];
            resolve({ ok: !b.animating && a.view === b.view, changed: b.animating ? { ...changed, animating: [a.animating, b.animating] } : changed });
          }, 250);
        }),
    );
    if (p.ok) return;
    seen.push(p);
  }
  throw new Error(`The map never settled. What changed in the last 250 ms windows:\n${seen.slice(-6).map((p) => JSON.stringify(p.changed)).join("\n")}`);
}

/** Double-click a region's name on the map, like a user flying in. */
async function dblclickRegion(page: Page, path: string) {
  const label = page.locator(`.labels .label.region[data-path="${path}"]`).first();
  await expect(label).toBeVisible();
  await settled(page);
  await label.dblclick();
  await expect.poll(() => page.evaluate(() => (window as any).__gitlands.store.getState().selection?.id)).toBe(await idOf(page, path));
  await settled(page);
}

test("zoom into A then C reveals D, E and F with labels", async ({ page }) => {
  await openApp(page);
  await expect.poll(() => labelPaths(page)).toContain("A");

  await dblclickRegion(page, "A");
  await expect.poll(() => labelPaths(page)).toContain("A/C");
  await dblclickRegion(page, "A/C");

  await expect.poll(() => labelPaths(page), { timeout: 5000 }).toEqual(expect.arrayContaining(["A/C/D", "A/C/E", "A/C/D/F"]));
  const crumbs = await page.locator(".breadcrumb").innerText();
  expect(crumbs).toContain("C");
});

test('fast travel to "F" lands the camera on it', async ({ page }) => {
  await openApp(page);
  await page.keyboard.press("Control+K");
  const input = page.getByPlaceholder("Fast travel to a file or folder…");
  await expect(input).toBeFocused();
  await input.fill("F");
  const result = page.getByTestId("search-result").filter({ has: page.locator(".path", { hasText: /^A\/C\/D\/F$/ }) });
  await expect(result).toBeVisible();
  await result.click();
  const fId = await idOf(page, "A/C/D/F");
  await expect.poll(() => page.evaluate(() => (window as any).__gitlands.store.getState().selection?.id)).toBe(fId);
  await settled(page);

  const landed = await page.evaluate((id) => {
    const g = (window as any).__gitlands;
    const st = g.store.getState();
    const wl = g.layout().worlds.get(st.worlds[0].id);
    const r = wl.regions.get(id);
    const [ox, oz] = st.worlds[0].offset;
    const dx = g.rig.x - (r.centroid[0] + ox);
    const dz = g.rig.z - (r.centroid[1] + oz);
    const radius = Math.sqrt(r.area / Math.PI);
    return { off: Math.hypot(dx, dz) / radius, selected: st.selection?.id === id };
  }, fId);
  expect(landed.selected).toBe(true);
  expect(landed.off).toBeLessThan(0.25);
  await expect.poll(() => labelPaths(page)).toContain("A/C/D/F/f.ts");
});

test("editing a file shows scaffolding within 1 s", async ({ page }) => {
  const file = join(E2E_REPO, "A", "C", "E", "e.ts");
  const original = readFileSync(file);
  try {
    await openApp(page);
    const eId = await idOf(page, "A/C/E/e.ts");
    await page.evaluate(async () => {
      const g = (window as any).__gitlands;
      const st = g.store.getState();
      const w = st.worlds[0];
      const id = (Object.values(w.snapshot.nodes) as any[]).find((n) => n.path === "A/C/E").id;
      await st.flyTo({ world: w.id, id }, { select: false });
    });
    await settled(page);
    const visible = () => page.evaluate((id) => (window as any).__gitlands.viewState.views[0].buildings.some((b: any) => b.id === id), eId);
    await expect.poll(visible).toBe(true);
    const scaffolded = () => page.evaluate((id) => ((window as any).__gitlands.buildings.marked.scaffold ?? []).includes(id), eId);
    expect(await scaffolded()).toBe(false);

    const t0 = Date.now();
    appendFileSync(file, "export const touched = true;\n");
    await expect.poll(scaffolded, { timeout: 1000, intervals: [25] }).toBe(true);
    test.info().annotations.push({ type: "latency", description: `${Date.now() - t0} ms` });
  } finally {
    writeFileSync(file, original);
  }
});

test("Esc flies back out", async ({ page }) => {
  await openApp(page);
  const d0 = await page.evaluate(() => (window as any).__gitlands.rig.distance);
  await dblclickRegion(page, "A");
  await dblclickRegion(page, "A/C");
  const d1 = await page.evaluate(() => (window as any).__gitlands.rig.distance);
  expect(d1).toBeLessThan(d0);
  await page.keyboard.press("Escape");
  await settled(page);
  const d2 = await page.evaluate(() => (window as any).__gitlands.rig.distance);
  expect(d2).toBeGreaterThan(d1);
});

test("trade routes show what a file imports and who imports it", async ({ page }) => {
  const file = join(E2E_REPO, "A", "C", "E", "e.ts");
  const original = readFileSync(file);
  try {
    writeFileSync(file, `import { f } from "../D/F/f";\n${original}`);
    await openApp(page);
    await page.getByTestId("toggle-routes").click();
    await expect.poll(() => page.evaluate(() => (window as any).__gitlands.store.getState().deps?.edges ?? null)).toEqual([{ from: "A/C/E/e.ts", to: "A/C/D/F/f.ts", count: 1 }]);
    // Select the importer: an outgoing route is drawn and the panel lists what it uses.
    await page.evaluate(async () => {
      const st = (window as any).__gitlands.store.getState();
      const id = (Object.values(st.worlds[0].snapshot.nodes) as any[]).find((n) => n.path === "A/C/E/e.ts").id;
      await st.flyTo({ world: "main", id });
    });
    await settled(page);
    await expect.poll(() => page.evaluate(() => (window as any).__gitlands.routes.roles)).toBe("out");
    // One arrowhead at the end and one on the way.
    expect(await page.evaluate(() => (window as any).__gitlands.routes.arrows)).toBe(2);
    await expect(page.getByTestId("routes-uses")).toContainText("f.ts");
    // From the imported side it's the other way round.
    await page.getByTestId("routes-uses").getByRole("button", { name: /f\.ts/ }).click();
    await expect(page.getByTestId("routes-used-by")).toContainText("e.ts");
    await expect.poll(() => page.evaluate(() => (window as any).__gitlands.routes.roles)).toBe("in");
  } finally {
    writeFileSync(file, original);
  }
});

test("a tour drives the bus from stop to stop", async ({ page }) => {
  const file = join(E2E_REPO, ".gitlands.yml");
  writeFileSync(
    file,
    `tours:
  - name: Sketch walk
    stops:
      - path: A/C/E/e.ts
        note: E lives here.
      - path: A/C/D/F/f.ts
        title: Deep in D
      - path: A/B
`,
  );
  try {
    await openApp(page);
    await page.getByTestId("open-tours").click();
    await page.getByTestId("tour-file:0").click();
    const state = () =>
      page.evaluate(() => {
        const g = (window as any).__gitlands;
        const st = g.store.getState();
        const sel = st.selection && st.worlds[0].snapshot.nodes[st.selection.id];
        return { stop: g.tour.stop, driving: g.tour.driving, selected: sel?.path ?? null };
      });
    const arrived = (stop: number, path: string) => expect.poll(state, { timeout: 15_000 }).toEqual({ stop, driving: false, selected: path });

    await arrived(0, "A/C/E/e.ts");
    await expect(page.getByTestId("tour-title")).toHaveText("e.ts");
    await expect(page.getByTestId("tour-guide")).toContainText("E lives here.");
    // The bus parked next to the building, and the camera is looking at it.
    const near = await page.evaluate(() => {
      const g = (window as any).__gitlands;
      const id = g.store.getState().selection.id;
      const b = g.layout().worlds.get("main").buildings.get(id);
      return { bus: Math.hypot(g.tour.bus.x - b.x, g.tour.bus.z - b.y) / b.size, cam: Math.hypot(g.rig.x - g.tour.bus.x, g.rig.z - g.tour.bus.z) / g.rig.distance };
    });
    expect(near.bus).toBeLessThan(3);
    expect(near.cam).toBeLessThan(0.05);

    // → drives on; Next while driving skips straight to the stop.
    await page.keyboard.press("ArrowRight");
    await expect.poll(state).toMatchObject({ stop: 1, driving: true });
    // The guide waits docked while the bus drives, so Skip holds still to be clicked.
    await page.getByTestId("tour-next").click();
    await expect.poll(state).toMatchObject({ stop: 1, driving: false });
    await arrived(1, "A/C/D/F/f.ts");
    await expect(page.getByTestId("tour-title")).toHaveText("Deep in D");

    await page.getByTestId("tour-next").click();
    await arrived(2, "A/B");
    await expect(page.getByTestId("tour-next")).toHaveText("Finish ✓");
    await page.keyboard.press("ArrowLeft");
    await arrived(1, "A/C/D/F/f.ts");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("tour-guide")).toHaveCount(0);
    await expect.poll(async () => (await state()).stop).toBe(-1);
  } finally {
    rmSync(file, { force: true });
  }
});

test("stage and unstage from the map, and read a file and its diff", async ({ page }) => {
  try {
    await openApp(page);
    const status = (path: string) =>
      page.evaluate((p) => {
        const c = (window as any).__gitlands.store.getState().changes.find((x: any) => x.path === p);
        return c ? `${c.status} ${c.staged ? "S" : "-"}${c.unstaged ? "U" : "-"}` : "clean";
      }, path);
    await expect.poll(() => status("A/C/D/F/f.ts")).toBe("modified -U");
    await page.evaluate(async () => {
      const st = (window as any).__gitlands.store.getState();
      const id = (Object.values(st.worlds[0].snapshot.nodes) as any[]).find((n) => n.path === "A/C/D/F/f.ts").id;
      await st.flyTo({ world: "main", id });
    });

    // Stage from the side panel: the map shows it staged; then unstage again.
    await page.getByTestId("git-actions").getByTestId("stage").click();
    await expect.poll(() => status("A/C/D/F/f.ts")).toBe("staged S-");
    // The building on the map gets its staged flag.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const st = (window as any).__gitlands.store.getState();
          return st.statuses.get(st.selection.id);
        }),
      )
      .toBe("staged");
    await page.getByTestId("git-actions").getByTestId("unstage").click();
    await expect.poll(() => status("A/C/D/F/f.ts")).toBe("modified -U");

    // The read-only viewer: the code with line numbers, then the diff.
    await page.getByTestId("view-file").click();
    const viewer = page.getByTestId("file-viewer");
    await expect(viewer.getByTestId("viewer-code")).toContainText("return 43; // modified");
    await expect(viewer.locator(".code-line .ln").first()).toHaveText("1");
    await expect(viewer.locator("[contenteditable], textarea, input")).toHaveCount(0);
    await viewer.getByTestId("viewer-tab-diff").click();
    await expect(viewer.locator(".code-line.del")).toContainText("return 42;");
    await expect(viewer.locator(".code-line.add")).toContainText("return 43; // modified");
    await expect(viewer.getByTestId("viewer-diff-stats")).toHaveText("+1 −1");
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);

    // The Changes panel lists staged and unstaged files with their own buttons.
    await page.evaluate(() => (window as any).__gitlands.store.getState().setPanel("changes"));
    const panel = page.getByTestId("changes-panel");
    await expect(panel.getByTestId("change-staged")).toContainText("notes.md");
    await panel.getByRole("button", { name: "Stage A/C/E/scratch.ts" }).click();
    await expect.poll(() => status("A/C/E/scratch.ts")).toBe("staged S-");
    await panel.getByRole("button", { name: "Unstage A/C/E/scratch.ts" }).click();
    await expect.poll(() => status("A/C/E/scratch.ts")).toBe("untracked -U");
  } finally {
    // Leave the scratch repo as the other tests expect it.
    execFileSync("git", ["-C", E2E_REPO, "restore", "--staged", "--", "A/C/D/F/f.ts"], { stdio: "ignore" });
    execFileSync("git", ["-C", E2E_REPO, "rm", "--cached", "-q", "--ignore-unmatch", "--", "A/C/E/scratch.ts"], { stdio: "ignore" });
  }
});

test("notes pin to the map and can be shared with the team", async ({ page }) => {
  const shared = join(E2E_REPO, ".gitlands");
  try {
    await openApp(page);
    const id = await page.evaluate(async () => {
      const st = (window as any).__gitlands.store.getState();
      const id = (Object.values(st.worlds[0].snapshot.nodes) as any[]).find((n) => n.path === "A/C/E/e.ts").id;
      await st.flyTo({ world: "main", id });
      return id as string;
    });

    // Write a note in the side panel; a pin appears on the building.
    const section = page.getByTestId("notes-section");
    await section.getByTestId("note-input").fill("Keep this in sync with f.ts");
    await section.getByTestId("note-add").click();
    await expect(section.getByTestId("note")).toContainText("Keep this in sync with f.ts");
    await expect
      .poll(() => page.evaluate(() => (window as any).__gitlands.pins.pins.map((p: any) => p.id)))
      .toContain(id);

    // Share it: the notes move into the repo.
    await page.getByTestId("open-notes").click();
    const panel = page.getByTestId("notes-panel");
    await expect(panel.getByTestId("note")).toHaveCount(1);
    await panel.getByTestId("notes-shared").check();
    await expect.poll(() => existsSync(join(shared, "notes.json"))).toBe(true);
    expect(readFileSync(join(shared, "notes.json"), "utf8")).toContain('"path": "A/C/E/e.ts"');

    // Unshare and delete: the repo file goes away and the pin with it.
    await panel.getByTestId("notes-shared").uncheck();
    await expect.poll(() => existsSync(shared)).toBe(false);
    await panel.getByTestId("note-delete").click();
    await expect(panel.getByTestId("note")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window as any).__gitlands.pins.pins.length)).toBe(0);
  } finally {
    rmSync(shared, { recursive: true, force: true });
  }
});

test("go inside a file: its functions are rooms, and a room opens its code", async ({ page }) => {
  await openApp(page);
  const id = await idOf(page, "A/C/D/F/f.ts");
  await page.evaluate((id) => (window as any).__gitlands.store.getState().flyTo({ world: "main", id }), id);
  const interior = () =>
    page.evaluate(() => {
      const v = (window as any).__gitlands.interior;
      return { id: v.id, open: v.open, entered: v.entered, rooms: v.rooms.map((r: any) => r.key), touched: [...v.touched] };
    });

  // The side panel lists the rooms; going inside takes the roof off.
  const rooms = page.getByTestId("rooms-section");
  await expect(rooms.getByTestId("room-item")).toHaveText(["function f✎"]);
  await rooms.getByTestId("go-inside").click();
  await expect.poll(interior).toEqual({ id, open: 1, entered: true, rooms: ["f"], touched: ["f"] });
  await expect(page.locator(".room-sign", { hasText: "f" })).toBeVisible();

  // A room opens the viewer on its lines.
  await rooms.getByTestId("room-item").click();
  const viewer = page.getByTestId("file-viewer");
  await expect(viewer.locator(".code-line.sel")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);

  // Esc steps back outside; Enter on the selected file goes in again.
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => (window as any).__gitlands.store.getState().interior)).toBeNull();
  await expect(rooms.getByTestId("go-inside")).toBeVisible();
  await page.locator("canvas").focus().catch(() => {});
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await interior()).entered).toBe(true);
});

test("Markdown files open as a rendered preview, with working links and images", async ({ page }) => {
  const guide = join(E2E_REPO, "A", "B", "guide.md");
  const image = join(E2E_REPO, "A", "B", "dot.png");
  writeFileSync(image, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));
  writeFileSync(
    guide,
    [
      "# Guide",
      "",
      "See the [notes](notes.md) and [the top](#guide).",
      "",
      "| Region | Files |",
      "| --- | --- |",
      "| B | 2 |",
      "",
      "- [x] done",
      "- [ ] to do",
      "",
      "![a dot](dot.png)",
      "",
      "```ts",
      "const answer: number = 42;",
      "```",
      "",
      '<script>window.__pwned = true</script><img src="x" onerror="window.__pwned = true">',
      "",
    ].join("\n"),
  );
  try {
    await openApp(page);
    await page.evaluate(() => (window as any).__gitlands.store.getState().openViewer("A/B/guide.md"));
    const viewer = page.getByTestId("file-viewer");
    const preview = viewer.getByTestId("viewer-preview");

    // Rendered, not raw: headings, tables, task lists, the repo's own image, colored code.
    await expect(viewer.getByTestId("viewer-tab-preview")).toHaveAttribute("aria-selected", "true");
    await expect(preview.locator("h1#guide")).toHaveText("Guide");
    await expect(preview.locator("td")).toHaveText(["B", "2"]);
    await expect(preview.locator("input[type=checkbox]")).toHaveCount(2);
    await expect(preview.locator('img[alt="a dot"]')).toHaveAttribute("src", /^data:image\/png;base64,/);
    await expect(preview.locator("pre span[style*=color]").first()).toBeVisible();
    // Raw HTML is sanitized: no scripts, no event handlers.
    await expect(preview.locator("script")).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__pwned)).toBeUndefined();

    // The Code tab still shows the source.
    await viewer.getByTestId("viewer-tab-code").click();
    await expect(viewer.getByTestId("viewer-code")).toContainText("# Guide");
    await viewer.getByTestId("viewer-tab-preview").click();

    // A link to another Markdown file opens it in the viewer, rendered too.
    await preview.getByRole("link", { name: "notes" }).click();
    await expect(viewer.locator(".viewer-title .path")).toHaveText("A/B/notes.md");
    await expect(viewer.getByTestId("viewer-preview")).toContainText("Notes for region B.");
  } finally {
    rmSync(guide, { force: true });
    rmSync(image, { force: true });
  }
});

test("open pull requests show on the map, with their review and checks", async ({ page }) => {
  // A stand-in for GitHub's GraphQL API, with one PR changing two files.
  const asked: Array<{ auth?: string; body: string }> = [];
  const github = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      asked.push({ auth: req.headers.authorization, body });
      res.setHeader("content-type", "application/json");
      if (req.method !== "POST" || req.url !== "/graphql") {
        res.statusCode = 404;
        return res.end(JSON.stringify({ message: "Not Found" }));
      }
      const files = [
        { path: "A/C/E/e.ts", additions: 3, deletions: 1, changeType: "MODIFIED" },
        { path: "A/C/D/F/f.ts", additions: 5, deletions: 0, changeType: "MODIFIED" },
      ];
      const pr = {
        number: 7,
        title: "Teach e and f to wave",
        url: "https://github.com/acme/sketch/pull/7",
        isDraft: false,
        author: { login: "octo" },
        baseRefName: "main",
        headRefName: "wave",
        updatedAt: new Date().toISOString(),
        additions: 8,
        deletions: 1,
        changedFiles: 2,
        reviewDecision: "APPROVED",
        commits: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE" } } }] },
        files: { nodes: files },
      };
      res.end(JSON.stringify({ data: { repository: { pullRequests: { nodes: [pr] } } } }));
    });
  });
  await new Promise<void>((resolve) => github.listen(E2E_GITHUB_PORT, "127.0.0.1", resolve));
  const git = (...args: string[]) => execFileSync("git", ["-C", E2E_REPO, ...args]);
  git("remote", "add", "origin", "https://github.com/acme/sketch.git");
  try {
    await openApp(page);
    await page.evaluate(() => (window as any).__gitlands.store.getState().loadPulls({ force: true }));
    const open = page.getByTestId("open-pulls");
    await expect(open).toHaveText("🔀 1");
    expect(asked[0]?.auth).toBe("Bearer e2e-token");
    expect(asked[0]?.body).toContain("acme");

    await open.click();
    const panel = page.getByTestId("pulls-panel");
    const row = panel.getByTestId("pull");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("#7 Teach e and f to wave");
    await expect(row).toContainText("Approved");
    await expect(row).toContainText("Checks failed");
    await expect(panel).toContainText("acme/sketch");

    // Picking it pins its files (#7) and flies to the folder holding them.
    await row.locator(".pull-main").click();
    await expect.poll(() => page.evaluate(() => (window as any).__gitlands.store.getState().pullFocus)).toBe(7);
    await settled(page);
    await expect
      .poll(() => page.evaluate(() => (window as any).__gitlands.pullPins.pins.map((p: { label: string }) => p.label)))
      .toContain("#7");

    // The side panel of a changed file lists the PR.
    const e = await idOf(page, "A/C/E/e.ts");
    await page.evaluate((id) => (window as any).__gitlands.store.getState().select({ world: "main", id }), e);
    await expect(page.getByTestId("pulls-section")).toContainText("#7");

    // Turned off in Settings: no button, no pins.
    await page.evaluate(() => (window as any).__gitlands.store.getState().updateSettings({ pulls: false }));
    await expect(open).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window as any).__gitlands.pullPins.pins.length)).toBe(0);
  } finally {
    await page.evaluate(() => (window as any).__gitlands?.store.getState().updateSettings({ pulls: true })).catch(() => {});
    git("remote", "remove", "origin");
    github.close();
  }
});
