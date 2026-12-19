/** Markdown previews: which files get one, and where their links go (pure). */

export function isMarkdown(path: string): boolean {
  return /\.(md|markdown|mdown|mkd|mkdn)$/i.test(path);
}

export type LinkTarget =
  | { kind: "external"; url: string }
  | { kind: "anchor"; id: string }
  | { kind: "repo"; path: string; anchor: string | null };

/**
 * Where a link in the Markdown file at `from` goes: a web page (opened in the browser), a
 * heading in this file, or another file or folder of the repo. Null for anything else
 * (`javascript:`, `file:`, or a path that climbs out of the repo).
 */
export function resolveLink(from: string, href: string): LinkTarget | null {
  const h = href.trim();
  if (!h) return null;
  if (/^(https?:|mailto:)/i.test(h)) return { kind: "external", url: h };
  if (h.startsWith("#")) return { kind: "anchor", id: decode(h.slice(1)) };
  // Any other scheme (javascript:, data:, file:, vscode:, …) or a protocol-relative URL.
  if (/^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith("//")) return null;
  const [beforeHash, ...rest] = h.split("#");
  const anchor = rest.length ? decode(rest.join("#")) : null;
  const rel = decode(beforeHash.split("?")[0]);
  const path = resolvePath(from, rel);
  if (path === null) return null;
  if (path === from && anchor) return { kind: "anchor", id: anchor };
  return { kind: "repo", path, anchor };
}

/** A repo path for `rel`, written in the file at `from` ("/x" = from the repo's top). */
export function resolvePath(from: string, rel: string): string | null {
  const base = rel.startsWith("/") ? [] : from.split("/").slice(0, -1);
  const parts = [...base];
  for (const seg of rel.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join("/");
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** GitHub's heading anchors: lowercase, punctuation dropped, spaces to dashes. */
export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}
