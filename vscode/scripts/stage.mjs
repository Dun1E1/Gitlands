// Puts the server binary and the built web UI into the extension before `vsce package`:
//   node scripts/stage.mjs <path to gitlands binary> <path to dist/> [version]
import { chmodSync, copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [bin, web, version] = process.argv.slice(2);
if (!bin || !web) {
  console.error("usage: node scripts/stage.mjs <gitlands binary> <dist dir> [version]");
  process.exit(2);
}
const ext = join(dirname(fileURLToPath(import.meta.url)), "..");
rmSync(join(ext, "bin"), { recursive: true, force: true });
rmSync(join(ext, "web"), { recursive: true, force: true });
mkdirSync(join(ext, "bin"));
const target = join(ext, "bin", basename(bin).endsWith(".exe") ? "gitlands.exe" : "gitlands");
copyFileSync(bin, target);
chmodSync(target, 0o755);
cpSync(web, join(ext, "web"), { recursive: true });
// A release tag (v1.2.3) sets the version; anything else (a branch name) leaves it.
if (version && /^v?\d+\.\d+\.\d+$/.test(version)) {
  const pkg = JSON.parse(readFileSync(join(ext, "package.json"), "utf8"));
  pkg.version = version.replace(/^v/, "");
  writeFileSync(join(ext, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
}
console.log(`staged ${target} and ${web}`);
