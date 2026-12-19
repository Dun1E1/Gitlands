/** Unified diffs (`git diff` output) → rows for the viewer, with old/new line numbers. */

export type DiffRowKind = "hunk" | "add" | "del" | "ctx" | "note";

export interface DiffRow {
  kind: DiffRowKind;
  /** Line numbers in the old / new file (absent where the line doesn't exist). */
  old?: number;
  new?: number;
  /** The line without its +/-/space prefix (or the hunk header / note text). */
  text: string;
}

export interface ParsedDiff {
  rows: DiffRow[];
  added: number;
  removed: number;
}

const HUNK = /^@@+ -(\d+)(?:,\d+)? (?:-\d+(?:,\d+)? )*\+(\d+)(?:,\d+)? @@+(.*)$/;

export function parseDiff(text: string): ParsedDiff {
  const rows: DiffRow[] = [];
  let added = 0;
  let removed = 0;
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  // Combined diffs (conflicts) have one prefix column per parent.
  let cols = 1;
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  for (const line of lines) {
    const h = HUNK.exec(line);
    if (h) {
      inHunk = true;
      cols = (line.match(/^@+/)?.[0].length ?? 2) - 1;
      oldNo = Number(h[1]);
      newNo = Number(h[2]);
      rows.push({ kind: "hunk", text: line });
      continue;
    }
    if (!inHunk) {
      if (line.startsWith("Binary files ")) rows.push({ kind: "note", text: "Binary file — no line-by-line changes to show." });
      else if (line === "new file" || line.startsWith("new file mode")) rows.push({ kind: "note", text: "New file" });
      else if (line.startsWith("deleted file mode")) rows.push({ kind: "note", text: "File deleted" });
      else if (line.startsWith("rename from ")) rows.push({ kind: "note", text: `Renamed from ${line.slice(12)}` });
      continue;
    }
    if (line.startsWith("\\")) continue; // "\ No newline at end of file"
    if (line.startsWith("diff ")) {
      inHunk = false;
      continue;
    }
    const prefix = line.slice(0, cols);
    const body = line.slice(cols);
    if (prefix.includes("+")) {
      rows.push({ kind: "add", new: newNo++, text: body });
      added++;
    } else if (prefix.includes("-")) {
      rows.push({ kind: "del", old: oldNo++, text: body });
      removed++;
    } else {
      rows.push({ kind: "ctx", old: oldNo++, new: newNo++, text: body });
    }
  }
  return { rows, added, removed };
}

const NAMES: Record<string, string> = {
  dockerfile: "docker",
  makefile: "make",
  "cmakelists.txt": "cmake",
  gemfile: "ruby",
  rakefile: "ruby",
  ".gitignore": "ini",
  ".gitattributes": "ini",
  ".editorconfig": "ini",
  ".env": "dotenv",
};

const EXTS: Record<string, string> = {
  mts: "typescript",
  cts: "typescript",
  mjs: "javascript",
  cjs: "javascript",
  h: "c",
  hh: "cpp",
  hpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  kts: "kotlin",
  pyi: "python",
  tf: "hcl",
  tfvars: "hcl",
  lock: "toml",
  txt: "",
  csv: "",
  log: "",
};

/**
 * The highlighting language for a file (a Shiki language id or alias), or "" for plain text.
 * `known` is the set of languages the highlighter has.
 */
export function languageFor(path: string, known: ReadonlySet<string>): string {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (name in NAMES) return known.has(NAMES[name]) ? NAMES[name] : "";
  if (name.startsWith("dockerfile")) return known.has("docker") ? "docker" : "";
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "";
  const ext = name.slice(dot + 1);
  const lang = ext in EXTS ? EXTS[ext] : ext;
  return lang && known.has(lang) ? lang : "";
}
