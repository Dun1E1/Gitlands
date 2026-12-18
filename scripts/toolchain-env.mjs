// Environment with a working Rust toolchain on PATH, even in a terminal opened before Rust was
// installed. On Windows with the GNU toolchain, MSYS2's UCRT64 tools must come before Git for
// Windows' mingw64 DLLs, or `windres` fails with "preprocessing failed".
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

export function toolchainEnv(extraEnv = {}) {
  const extra = [];
  const cargoBin = join(process.env.CARGO_HOME ?? join(homedir(), ".cargo"), "bin");
  if (existsSync(cargoBin)) extra.push(cargoBin);
  if (process.platform === "win32") {
    const ucrt = process.env.GITLANDS_MSYS_BIN ?? "C:\\msys64\\ucrt64\\bin";
    if (existsSync(join(ucrt, "windres.exe"))) extra.unshift(ucrt);
  }
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  return { ...process.env, ...extraEnv, [pathKey]: [...extra, process.env[pathKey] ?? ""].join(delimiter) };
}
