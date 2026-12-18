/** Small fuzzy matcher for fast travel: subsequence match with bonuses for word starts, basename and contiguity. */

export interface Match {
  score: number;
  /** Indices of matched characters in the candidate. */
  hits: number[];
}

const SEP = new Set(["/", "_", "-", ".", " "]);

export function fuzzyMatch(query: string, cand: string): Match | null {
  const q = query.toLowerCase().replace(/\s+/g, "");
  if (!q) return { score: 0, hits: [] };
  const c = cand.toLowerCase();
  const base = c.lastIndexOf("/") + 1;
  // Exact basename / substring matches are best.
  const name = c.slice(base);
  if (name === q) return { score: 1000 - c.length * 0.1, hits: range(base, q.length) };
  const sub = name.indexOf(q);
  if (sub >= 0) return { score: 800 - sub * 2 - c.length * 0.1, hits: range(base + sub, q.length) };
  const anySub = c.indexOf(q);
  if (anySub >= 0) return { score: 600 - anySub * 0.5 - c.length * 0.1, hits: range(anySub, q.length) };

  let score = 0;
  const hits: number[] = [];
  let ci = 0;
  let prev = -2;
  for (let qi = 0; qi < q.length; qi++) {
    const ch = q[qi];
    let found = -1;
    // Prefer a word-start occurrence.
    for (let k = ci; k < c.length; k++) {
      if (c[k] === ch && (k === 0 || SEP.has(c[k - 1]))) {
        found = k;
        break;
      }
    }
    if (found < 0 || (prev >= 0 && c.indexOf(ch, ci) === prev + 1)) found = c.indexOf(ch, ci);
    if (found < 0) return null;
    score += 10;
    if (found === prev + 1) score += 15;
    if (found === 0 || SEP.has(c[found - 1])) score += 20;
    if (found >= base) score += 8;
    score -= Math.min(10, found - ci) * 0.5;
    hits.push(found);
    prev = found;
    ci = found + 1;
  }
  return { score: score - c.length * 0.1, hits };
}

function range(start: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => start + i);
}

export function fuzzySearch<T>(query: string, items: T[], key: (t: T) => string, limit = 50): Array<{ item: T; match: Match }> {
  const out: Array<{ item: T; match: Match }> = [];
  for (const item of items) {
    const m = fuzzyMatch(query, key(item));
    if (m) out.push({ item, match: m });
  }
  out.sort((a, b) => b.match.score - a.match.score || (key(a.item) < key(b.item) ? -1 : 1));
  return out.slice(0, limit);
}
