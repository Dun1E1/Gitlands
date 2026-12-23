/**
 * When Gitlands runs inside an editor (the VS Code extension shows it in an iframe), files open
 * in that editor, and the map can follow the file being edited. The page and the editor talk
 * with postMessage; the extension's webview relays between the iframe and VS Code.
 *
 * URL: `?api=<server>&host=vscode#token=<secret>` (the token stays out of the request line).
 */

export type ToHost =
  | { type: "open"; root: string; path: string; line?: number }
  | { type: "reveal"; root: string; path: string }
  /** Show a file's changes in the editor's own diff view (staged: index vs HEAD; else working tree vs index). */
  | { type: "diff"; root: string; path: string; staged: boolean; status: string }
  /** Open a web page in the user's browser (iframes in a webview can't). */
  | { type: "openUrl"; url: string }
  /** Ask the editor to sign in to GitHub (VS Code shows its own sign-in). */
  | { type: "githubSignIn" }
  | { type: "ready" };

export type FromHost =
  | { type: "focus"; file: string }
  /** The editor's GitHub sign-in (null: signed out). */
  | { type: "github"; token: string | null; account: string | null };

export function hostName(): string | null {
  if (typeof window === "undefined" || window.parent === window) return null;
  return new URLSearchParams(window.location.search).get("host");
}

export function inEditorHost(): boolean {
  return hostName() === "vscode";
}

/** The map in VS Code's Side Bar: the whole app, in a narrow column (`&view=sidebar`). */
export function inSidebar(): boolean {
  return inEditorHost() && new URLSearchParams(window.location.search).get("view") === "sidebar";
}

/** The folders of a multi-root workspace (`&folders=<JSON array of paths>`), if the editor has several open. */
export function hostFolders(): string[] {
  if (!inEditorHost()) return [];
  try {
    const list: unknown = JSON.parse(new URLSearchParams(window.location.search).get("folders") ?? "[]");
    return Array.isArray(list) ? list.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}

export function apiToken(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.hash.slice(1)).get("token");
}

export function postToHost(msg: ToHost) {
  window.parent.postMessage({ gitlands: msg }, "*");
}

export function onHostMessage(cb: (msg: FromHost) => void): () => void {
  const on = (e: MessageEvent) => {
    if (e.source !== window.parent) return;
    const m = (e.data as { gitlands?: FromHost } | null)?.gitlands;
    if (m && typeof m.type === "string") cb(m);
  };
  window.addEventListener("message", on);
  return () => window.removeEventListener("message", on);
}

/** `file` (absolute, any slashes) as a path inside `root`, or null if it is outside. */
export function repoRelative(root: string, file: string): string | null {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const r = norm(root);
  const f = norm(file);
  // Windows paths compare without case (and drive letters come both ways).
  const win = /^[a-z]:\//i.test(r);
  const [a, b] = win ? [r.toLowerCase(), f.toLowerCase()] : [r, f];
  if (b === a) return "";
  return b.startsWith(a + "/") ? f.slice(r.length + 1) : null;
}
