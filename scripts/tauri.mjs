// `pnpm tauri ...` with a working Rust toolchain on PATH (see toolchain-env.mjs).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { toolchainEnv } from "./toolchain-env.mjs";

// `pnpm tauri dev <repo>`: hand the repo to the app through the environment, because args
// after `--` would also be mixed with cargo's own flags.
let args = process.argv.slice(2);
const repoEnv = {};
if (args[0] === "dev" && args[1] && !args[1].startsWith("-") && existsSync(args[1])) {
  repoEnv.GITLANDS_REPO = resolve(args[1]);
  args = [args[0], ...args.slice(2)];
}

const r = spawnSync("tauri", args, { stdio: "inherit", env: toolchainEnv(repoEnv), shell: process.platform === "win32" });
process.exit(r.status ?? 1);
