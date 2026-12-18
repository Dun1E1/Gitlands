// Runs a bash script portably. On Windows a bare `bash` usually resolves to the WSL launcher
// (C:\Windows\System32\bash.exe), so prefer the bash that ships with Git for Windows.
// Usage: node scripts/run-bash.mjs <script> [args...]
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export function findBash() {
  if (process.platform !== "win32") return "bash";
  if (process.env.GITLANDS_BASH && existsSync(process.env.GITLANDS_BASH)) return process.env.GITLANDS_BASH;
  const candidates = [];
  try {
    // e.g. C:/Program Files/Git/mingw64/libexec/git-core → C:/Program Files/Git
    const execPath = execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim();
    const gitRoot = resolve(execPath, "..", "..", "..");
    candidates.push(join(gitRoot, "bin", "bash.exe"), join(gitRoot, "usr", "bin", "bash.exe"));
  } catch {
    /* git not on PATH; try the usual install locations */
  }
  for (const base of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs")]) {
    if (base) candidates.push(join(base, "Git", "bin", "bash.exe"));
  }
  const found = candidates.find((p) => existsSync(p));
  if (!found) {
    console.error("Could not find Git Bash. Install Git for Windows, or set GITLANDS_BASH to a bash.exe.");
    process.exit(1);
  }
  return found;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const [script, ...args] = process.argv.slice(2);
  const root = resolve(dirname(import.meta.filename), "..");
  const r = spawnSync(findBash(), [script, ...args], { cwd: root, stdio: "inherit" });
  process.exit(r.status ?? 1);
}
