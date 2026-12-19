/**
 * Read-only file viewer, GitHub style: line numbers, syntax colors, and the file's diff when it
 * has changes. Shows the working tree, or the file as it was while time travelling. There is
 * deliberately no way to edit here; "Open in editor" hands off to the real editor.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { parseDiff, type DiffRow } from "../lib/diff";
import { highlightLines, type Token } from "../lib/highlight";
import { isMarkdown } from "../lib/markdown";
import type { FileContent, FileDiff } from "../lib/types";
import { useApp } from "../store";
import { fmtBytes } from "./hooks";
import { Tokens } from "./Tokens";

/** The Markdown renderer loads the first time a preview opens. */
const MarkdownView = lazy(() => import("./MarkdownView"));

/** Longer files show their first lines only (the browser slows down beyond this). */
const MAX_LINES = 10_000;

type Load<T> = { state: "loading" } | { state: "error"; message: string } | { state: "ok"; value: T };

/** `lines`: a range to pick out and scroll to (a room of the file's interior). */
function CodeView({ content, lines: focus }: { content: FileContent; lines?: [number, number] }) {
  const lines = useMemo(() => {
    const t = content.text ?? "";
    const all = t.split("\n");
    if (all.length > 1 && all[all.length - 1] === "") all.pop();
    return all;
  }, [content]);
  const [tokens, setTokens] = useState<Token[][] | null>(null);
  const [sel, setSel] = useState<[number, number] | null>(focus ?? null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    setSel(focus);
    // Put the range's first line near the top, with a little of what comes before.
    const row = box.current?.querySelector<HTMLElement>(`[data-line="${Math.max(1, focus[0] - 2)}"]`);
    row?.scrollIntoView({ block: "start" });
  }, [focus?.[0], focus?.[1], content]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let alive = true;
    setTokens(null);
    void highlightLines(content.text ?? "", content.path).then((t) => alive && setTokens(t));
    return () => {
      alive = false;
    };
  }, [content]);

  if (content.binary) return <p className="viewer-note">This is a binary file (an image, archive or similar), so there's no text to show.</p>;
  if (!content.text) return <p className="viewer-note">This file is empty.</p>;
  const shown = lines.slice(0, MAX_LINES);
  const pick = (n: number, range: boolean) => setSel(range && sel ? [Math.min(sel[0], n), Math.max(sel[0], n)] : [n, n]);
  return (
    <>
      <div className="code" role="table" aria-label={`${content.path} contents`} data-testid="viewer-code" ref={box}>
        {shown.map((line, i) => {
          const n = i + 1;
          const on = sel && n >= sel[0] && n <= sel[1];
          return (
            <div key={n} className={`code-line ${on ? "sel" : ""}`} role="row" data-line={n}>
              <span className="ln" role="rowheader" onClick={(e) => pick(n, e.shiftKey)} title="Highlight this line (Shift: a range)">
                {n}
              </span>
              <span className="src" role="cell">
                <Tokens tokens={tokens?.[i]} text={line} />
              </span>
            </div>
          );
        })}
      </div>
      {(lines.length > MAX_LINES || content.truncated) && (
        <p className="viewer-note">
          Showing the first {shown.length.toLocaleString()} lines of a {fmtBytes(content.size)} file. Open it in your editor to see the rest.
        </p>
      )}
    </>
  );
}

function DiffView({ diff, path }: { diff: FileDiff; path: string }) {
  const parsed = useMemo(() => parseDiff(diff.text), [diff]);
  const [tokens, setTokens] = useState<Map<DiffRow, Token[]> | null>(null);
  useEffect(() => {
    // Color the changed code like the file itself (lines are highlighted together, in order).
    let alive = true;
    setTokens(null);
    const code = parsed.rows.filter((r) => r.kind === "add" || r.kind === "del" || r.kind === "ctx");
    void highlightLines(code.map((r) => r.text).join("\n"), path).then((t) => {
      if (!alive || !t) return;
      setTokens(new Map(code.map((r, i) => [r, t[i] ?? []])));
    });
    return () => {
      alive = false;
    };
  }, [parsed, path]);

  if (!parsed.rows.length) return <p className="viewer-note">No {diff.staged ? "staged" : "unstaged"} changes in this file.</p>;
  return (
    <>
      <div className="code diff" role="table" aria-label={`Changes to ${path}`} data-testid="viewer-diff">
        {parsed.rows.map((r, i) =>
          r.kind === "hunk" || r.kind === "note" ? (
            <div key={i} className={`code-line ${r.kind}`} role="row">
              <span className="ln" />
              <span className="ln" />
              <span className="src">{r.text}</span>
            </div>
          ) : (
            <div key={i} className={`code-line ${r.kind}`} role="row">
              <span className="ln">{r.old ?? ""}</span>
              <span className="ln">{r.new ?? ""}</span>
              <span className="src">
                <i className="sign">{r.kind === "add" ? "+" : r.kind === "del" ? "−" : " "}</i>
                <Tokens tokens={tokens?.get(r)} text={r.text} />
              </span>
            </div>
          ),
        )}
      </div>
      {diff.truncated && <p className="viewer-note">This diff is very large; only its beginning is shown.</p>}
    </>
  );
}

export function FileViewer() {
  const viewer = useApp((s) => s.viewer);
  const close = useApp((s) => s.closeViewer);
  const open = useApp((s) => s.openViewer);
  const backend = useApp((s) => s.backend);
  const root = useApp((s) => s.root);
  const changes = useApp((s) => s.changes);
  const statusVersion = useApp((s) => s.statusVersion);
  const stage = useApp((s) => s.stagePaths);
  const unstage = useApp((s) => s.unstagePaths);
  const openInEditor = useApp((s) => s.openInEditor);
  // While time travelling or comparing, show the file as it is on the map: at that commit.
  const rev = useApp((s) => (s.timeIndex !== null ? s.timeline[s.timeIndex]?.sha : (s.compare?.head ?? undefined)));
  const [content, setContent] = useState<Load<FileContent>>({ state: "loading" });
  const [diff, setDiff] = useState<Load<FileDiff>>({ state: "loading" });

  const path = viewer?.path ?? "";
  const entry = rev ? undefined : changes.find((c) => c.path === path);
  const markdown = isMarkdown(path);
  const tab = viewer?.tab === "diff" && entry ? "diff" : viewer?.tab === "preview" && markdown ? "preview" : "code";
  const staged = !!viewer?.staged;

  // The file's text (again after changes on disk, so the view stays current).
  useEffect(() => {
    if (!viewer || !backend || !root) return;
    let alive = true;
    backend.readFile(root, viewer.path, rev).then(
      (value) => alive && setContent({ state: "ok", value }),
      (e) => alive && setContent({ state: "error", message: String(e).replace(/^Error: /, "") }),
    );
    return () => {
      alive = false;
    };
  }, [viewer?.path, backend, root, rev, statusVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!viewer || !backend || !root || tab !== "diff") return;
    let alive = true;
    backend.getDiff(root, viewer.path, staged).then(
      (value) => alive && setDiff({ state: "ok", value }),
      (e) => alive && setDiff({ state: "error", message: String(e).replace(/^Error: /, "") }),
    );
    return () => {
      alive = false;
    };
  }, [viewer?.path, backend, root, tab, staged, statusVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setContent({ state: "loading" }), [path, rev]);
  useEffect(() => setDiff({ state: "loading" }), [path, staged]);

  // Keys stay in the viewer (arrows scroll it instead of panning the map); Esc closes it.
  useEffect(() => {
    if (!viewer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [viewer, close]);

  if (!viewer) return null;
  const name = path.slice(path.lastIndexOf("/") + 1);
  const c = content.state === "ok" ? content.value : null;
  const lineCount = c?.text ? c.text.split("\n").length - (c.text.endsWith("\n") ? 1 : 0) : 0;
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toUpperCase() : "";
  const copy = () => c?.text && navigator.clipboard?.writeText(c.text).catch(() => {});

  return (
    <div className="modal-backdrop viewer-backdrop" onMouseDown={close}>
      <div className="viewer" role="dialog" aria-modal="true" aria-label={`View ${name}`} data-testid="file-viewer" onMouseDown={(e) => e.stopPropagation()}>
        <header className="viewer-head">
          <div className="viewer-title">
            <h2>📄 {name}</h2>
            <div className="mono path">{path}</div>
            <div className="viewer-meta">
              {c && !c.binary && <span>{lineCount.toLocaleString()} lines</span>}
              {c && <span>{fmtBytes(c.size)}</span>}
              {ext && <span>{ext}</span>}
              {rev && <span title={rev}>at commit {rev.slice(0, 7)}</span>}
              <span className="badge">Read-only</span>
            </div>
          </div>
          <div className="viewer-actions">
            {entry?.unstaged && (
              <button className="btn" onClick={() => void stage([path]).then(() => tab === "diff" && open(path, { tab, staged: true }))} data-testid="viewer-stage">
                ＋ Stage
              </button>
            )}
            {entry?.staged && (
              <button className="btn" onClick={() => void unstage([path]).then(() => tab === "diff" && open(path, { tab, staged: false }))} data-testid="viewer-unstage">
                － Unstage
              </button>
            )}
            <button className="btn" onClick={copy} disabled={!c?.text}>
              📋 Copy
            </button>
            {!rev && (
              <button className="btn" onClick={() => void openInEditor(path)}>
                ✏️ Open in editor
              </button>
            )}
            <button className="close" onClick={close} aria-label="Close (Esc)">
              ×
            </button>
          </div>
        </header>
        <nav className="viewer-tabs" role="tablist">
          {markdown && (
            <button role="tab" aria-selected={tab === "preview"} className={tab === "preview" ? "on" : ""} onClick={() => open(path, { tab: "preview", staged })} data-testid="viewer-tab-preview">
              Preview
            </button>
          )}
          <button role="tab" aria-selected={tab === "code"} className={tab === "code" ? "on" : ""} onClick={() => open(path, { tab: "code", staged })} data-testid="viewer-tab-code">
            Code
          </button>
          {entry && (
            <button role="tab" aria-selected={tab === "diff"} className={tab === "diff" ? "on" : ""} onClick={() => open(path, { tab: "diff", staged })} data-testid="viewer-tab-diff">
              Changes
            </button>
          )}
          {tab === "diff" && entry?.staged && entry.unstaged && (
            <span className="seg" role="group" aria-label="Which changes">
              <button className={!staged ? "on" : ""} onClick={() => open(path, { tab: "diff", staged: false })}>
                Not staged
              </button>
              <button className={staged ? "on" : ""} onClick={() => open(path, { tab: "diff", staged: true })}>
                Staged
              </button>
            </span>
          )}
          {tab === "diff" && diff.state === "ok" && <DiffStats text={diff.value.text} />}
        </nav>
        <div className="viewer-body">
          {tab !== "diff" ? (
            content.state === "loading" ? (
              <p className="viewer-note">
                <span className="spinner" /> Opening {name}…
              </p>
            ) : content.state === "error" ? (
              <p className="viewer-note">{content.message}</p>
            ) : tab === "preview" && !content.value.binary ? (
              <Suspense
                fallback={
                  <p className="viewer-note">
                    <span className="spinner" /> Rendering {name}…
                  </p>
                }
              >
                <MarkdownView text={content.value.text ?? ""} path={path} rev={rev} />
                {content.value.truncated && <p className="viewer-note">Only the beginning of this {fmtBytes(content.value.size)} file is shown. Open it in your editor to see the rest.</p>}
              </Suspense>
            ) : (
              <CodeView content={content.value} lines={viewer?.lines} />
            )
          ) : diff.state === "loading" ? (
            <p className="viewer-note">
              <span className="spinner" /> Comparing…
            </p>
          ) : diff.state === "error" ? (
            <p className="viewer-note">{diff.message}</p>
          ) : (
            <DiffView diff={diff.value} path={path} />
          )}
        </div>
      </div>
    </div>
  );
}

function DiffStats({ text }: { text: string }) {
  const { added, removed } = useMemo(() => parseDiff(text), [text]);
  return (
    <span className="diff-stats" data-testid="viewer-diff-stats">
      <b className="plus">+{added}</b> <b className="minus">−{removed}</b>
    </span>
  );
}
