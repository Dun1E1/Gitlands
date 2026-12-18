// `pnpm tauri ...` with a working Rust toolchain on PATH, even in a terminal opened before Rust
// was installed. On Windows with the GNU toolchain, MSYS2's UCRT64 tools must come before Git
// for Windows' mingw64 DLLs, or `windres` fails with "preprocessing failed".
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";

const extra = [];
const cargoBin = join(process.env.CARGO_HOME ?? join(homedir(), ".cargo"), "bin");
if (existsSync(cargoBin)) extra.push(cargoBin);
if (process.platform === "win32") {
  const ucrt = process.env.GITLANDS_MSYS_BIN ?? "C:\\msys64\\ucrt64\\bin";
  if (existsSync(join(ucrt, "windres.exe"))) extra.unshift(ucrt);
}
// `pnpm tauri dev <repo>`: hand the repo to the app through the environment, because args
// after `--` would also be mixed with cargo's own flags.
let args = process.argv.slice(2);
const repoEnv = {};
if (args[0] === "dev" && args[1] && !args[1].startsWith("-") && existsSync(args[1])) {
  repoEnv.GITLANDS_REPO = resolve(args[1]);
  args = [args[0], ...args.slice(2)];
}

const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
const env = { ...process.env, ...repoEnv, [pathKey]: [...extra, process.env[pathKey] ?? ""].join(delimiter) };

const r = spawnSync("tauri", args, { stdio: "inherit", env, shell: process.platform === "win32" });
process.exit(r.status ?? 1);
