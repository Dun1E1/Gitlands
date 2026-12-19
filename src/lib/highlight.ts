/**
 * Syntax highlighting for the file viewer (Shiki, GitHub's light theme). Loaded on first use,
 * each language on demand, with the pure-JS regex engine (no WebAssembly), so none of it
 * weighs on startup.
 */
import type { HighlighterCore, ThemedToken } from "shiki/core";
import { languageFor } from "./diff";

/** Bigger files are shown as plain text: highlighting them would take seconds. */
export const HIGHLIGHT_MAX_LINES = 5000;
export const HIGHLIGHT_MAX_CHARS = 400_000;

export interface Token {
  text: string;
  color?: string;
  /** Bit flags: 1 italic, 2 bold, 4 underline. */
  style?: number;
}

let core: Promise<{ h: HighlighterCore; langs: Record<string, () => Promise<unknown>> }> | null = null;

function load() {
  core ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }, { bundledLanguages }, githubLight] = await Promise.all([
      import("shiki/core"),
      import("shiki/engine/javascript"),
      import("shiki/langs"),
      import("shiki/themes/github-light.mjs"),
    ]);
    const h = await createHighlighterCore({ themes: [githubLight], langs: [], engine: createJavaScriptRegexEngine({ forgiving: true }) });
    return { h, langs: bundledLanguages as Record<string, () => Promise<unknown>> };
  })();
  return core;
}

/**
 * Lines of colored tokens for `text`, or null when it's shown plain (unknown language, too big,
 * or the highlighter failed).
 */
export async function highlightLines(text: string, path: string): Promise<Token[][] | null> {
  if (text.length > HIGHLIGHT_MAX_CHARS) return null;
  let lineCount = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10 && ++lineCount > HIGHLIGHT_MAX_LINES) return null;
  try {
    const { h, langs } = await load();
    const lang = languageFor(path, new Set(Object.keys(langs)));
    if (!lang) return null;
    if (!h.getLoadedLanguages().includes(lang)) await h.loadLanguage(langs[lang]() as never);
    const lines: ThemedToken[][] = h.codeToTokensBase(text, { lang, theme: "github-light" });
    return lines.map((l) => l.map((t) => ({ text: t.content, color: t.color, style: t.fontStyle && t.fontStyle > 0 ? t.fontStyle : undefined })));
  } catch (e) {
    console.warn("highlighting failed", e);
    return null;
  }
}
