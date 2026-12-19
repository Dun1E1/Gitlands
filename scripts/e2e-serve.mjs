// Starts the Gitlands HTTP backend on a fresh copy of the `sketch` fixture, for Playwright.
// The copy lives at <tmp>/gitlands-e2e/sketch so tests can edit files in it (see e2e/env.ts).
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { E2E_GITHUB_PORT, E2E_PORT, E2E_REPO } from "../e2e/env.ts";
import { findBash } from "./run-bash.mjs";

const root = resolve(import.meta.dirname, "..");
const fixture = join(root, "fixtures", "sketch");
if (!existsSync(join(fixture, ".git"))) {
  const r = spawnSync(findBash(), ["scripts/make-fixtures.sh", "sketch"], { cwd: root, stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
rmSync(E2E_REPO, { recursive: true, force: true });
cpSync(fixture, E2E_REPO, { recursive: true });
// A fresh cache every run: layout seeds saved by earlier runs (or by the app itself) would
// otherwise change where things land, and with it which labels show.
const cache = join(E2E_REPO, "..", "cache");
rmSync(cache, { recursive: true, force: true });
// GitHub is a local stand-in, signed in with a dummy token (never the real GitHub CLI login).
const env = { ...process.env, GITLANDS_CACHE_DIR: cache, GITLANDS_GITHUB_API: `http://127.0.0.1:${E2E_GITHUB_PORT}`, GITHUB_TOKEN: "e2e-token" };

const exe = join(root, "src-tauri", "target", "debug", process.platform === "win32" ? "gitlands.exe" : "gitlands");
const args = ["--serve", E2E_REPO, "--port", String(E2E_PORT)];
const child = existsSync(exe) && !process.env.GITLANDS_E2E_CARGO
  ? spawn(exe, args, { stdio: "inherit", env })
  : spawn("cargo", ["run", "--manifest-path", "src-tauri/Cargo.toml", "--", ...args], { cwd: root, stdio: "inherit", env });
const stop = () => child.kill();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => process.exit(code ?? 0));
