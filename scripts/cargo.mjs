// `pnpm test:rust`, `pnpm serve`, ...: run cargo with the toolchain on PATH (see toolchain-env.mjs).
// The fixture tests shell out to bash; on Windows a bare `bash` from Rust resolves to the WSL
// launcher in System32 (searched before PATH), so hand them Git Bash through GITLANDS_BASH.
import { spawnSync } from "node:child_process";
import { findBash } from "./run-bash.mjs";
import { toolchainEnv } from "./toolchain-env.mjs";

const extra = process.platform === "win32" ? { GITLANDS_BASH: findBash() } : {};
const r = spawnSync("cargo", process.argv.slice(2), { stdio: "inherit", env: toolchainEnv(extra) });
process.exit(r.status ?? 1);
