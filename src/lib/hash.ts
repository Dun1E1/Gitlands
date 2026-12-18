/** FNV-1a 64 of a repo-relative path → 16 hex chars. Mirrors `node_id` in src-tauri/src/util.rs. */
export function nodeId(path: string): string {
  const bytes = new TextEncoder().encode(path);
  // 64-bit FNV-1a with two 32-bit halves (hi, lo).
  let hi = 0xcbf29ce4;
  let lo = 0x84222325;
  for (const b of bytes) {
    lo = (lo ^ b) >>> 0;
    // h *= 0x100000001b3  → (hi,lo) * (0x100, 0x000001b3)
    const loMul = lo * 0x1b3;
    const carry = Math.floor(loMul / 0x100000000);
    const newLo = loMul >>> 0;
    const newHi = (Math.imul(hi, 0x1b3) + Math.imul(lo, 0x100) + carry) >>> 0;
    hi = newHi;
    lo = newLo;
  }
  return hi.toString(16).padStart(8, "0") + lo.toString(16).padStart(8, "0");
}

/** Fast 32-bit FNV-1a, used to seed per-node PRNGs. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic hue (0–360) for a name, e.g. an author. */
export function hueOf(name: string): number {
  return hash32(name) % 360;
}
