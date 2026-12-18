#!/usr/bin/env node
// Dump fixture snapshots to fixtures/<name>.json with the built `gitlands --dump-json`,
// so the TS layout tests can run on the real `medium` tree.
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["release", "debug"]
  .map((p) => join(root, "src-tauri", "target", p, process.platform === "win32" ? "gitlands.exe" : "gitlands"))
  .find(existsSync);
if (!exe) {
  console.error("Build the Rust binary first: cargo build --manifest-path src-tauri/Cargo.toml");
  process.exit(1);
}
for (const name of process.argv.slice(2).length ? process.argv.slice(2) : ["sketch", "medium"]) {
  const repo = join(root, "fixtures", name);
  if (!existsSync(join(repo, ".git"))) {
    console.error(`missing fixture ${name}: run pnpm fixtures`);
    process.exit(1);
  }
  const json = execFileSync(exe, ["--dump-json", repo], { maxBuffer: 1 << 30 });
  writeFileSync(join(root, "fixtures", `${name}.json`), json);
  console.log(`fixtures/${name}.json`);
}
