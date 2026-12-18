/** Helpers for repositories downloaded from an address (see src-tauri/src/remote.rs). */

/** "https://github.com/owner/repo.git" → "owner/repo" (for messages while it downloads). */
export function remoteName(url: string): string {
  const s = url.trim().replace(/\/+$/, "").replace(/\.git$/, "");
  const path = s.includes("://") ? s.split("://")[1].split("/").slice(1) : s.includes("@") && s.includes(":") ? s.split(":").pop()!.split("/") : s.split("/");
  const parts = path.filter(Boolean);
  return parts.slice(-2).join("/") || s;
}

export function sameRepoPath(a: string, b: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return norm(a) === norm(b);
}
