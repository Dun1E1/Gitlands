/** Left sidebar: the repo as a plain folder tree, kept in sync with the map. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { inSidebar } from "../lib/host";
import { PALETTES } from "../lib/palette";
import { useApp, type CompareMark } from "../store";
import { dirIdOf } from "../world/colors";
import { ancestorsOf, changeCounts, visibleRows, type TreeRow } from "./tree";

const ROW_H = 24;
const OVERSCAN = 12;
const MIN_W = 200;
const MAX_W = 560;

const STATUS_LETTER: Record<string, string> = {
  modified: "M",
  staged: "S",
  untracked: "U",
  deleted: "D",
  conflicted: "!",
  renamed: "R",
};
const MARK_LETTER: Record<CompareMark, string> = {
  added: "A",
  removed: "D",
  modified: "M",
  renamed: "R",
};
const MARK_COLOR: Record<CompareMark, string> = {
  added: "#3cb371",
  removed: "#9a9a9a",
  modified: "#f0a020",
  renamed: "#b07de0",
};

export function FileTree() {
  const main = useApp((s) => s.worlds.find((w) => w.kind === "main"));
  const statuses = useApp((s) => s.statuses);
  const live = useApp((s) => s.timeIndex === null && !s.compare);
  const selection = useApp((s) => s.selection);
  const hover = useApp((s) => s.hover);
  const palette = useApp((s) => s.settings.palette);
  const width = useApp((s) => s.settings.treeWidth);
  const { flyTo, setHover, updateSettings, openInEditor } = useApp.getState();

  const snap = main?.snapshot;
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState("");
  const [active, setActive] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(600);
  const [dragW, setDragW] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // A new repo starts with its top-level folders closed.
  const rootId = snap?.rootId;
  useEffect(() => {
    setExpanded(new Set());
    setFilter("");
    setActive(null);
  }, [rootId]);

  const rows = useMemo(() => (snap ? visibleRows(snap, expanded, filter) : []), [snap, expanded, filter]);
  const index = useMemo(() => new Map(rows.map((r, i) => [r.id, i])), [rows]);
  const counts = useMemo(() => (snap && live ? changeCounts(snap, statuses) : new Map<string, number>()), [snap, statuses, live]);

  const selectedId = selection?.world === "main" ? dirIdOf(selection.id) : null;

  // Picking something on the map opens its folders here and scrolls it into view.
  useEffect(() => {
    if (!snap || !selectedId || !snap.nodes[selectedId]) return;
    setActive(selectedId);
    const anc = ancestorsOf(snap, selectedId);
    setExpanded((prev) => (anc.every((a) => prev.has(a)) ? prev : new Set([...prev, ...anc])));
  }, [snap, selectedId]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewH(el.clientHeight));
    ro.observe(el);
    setViewH(el.clientHeight);
    return () => ro.disconnect();
  }, [snap]);

  const scrollToRow = (id: string) => {
    const el = listRef.current;
    const i = index.get(id);
    if (!el || i === undefined) return;
    const top = i * ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_H - el.clientHeight;
  };
  useEffect(() => {
    if (active) scrollToRow(active);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, index]);

  if (!snap || !main) return null;

  const toggle = (id: string, open?: boolean) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (open ?? !next.has(id)) next.add(id);
      else next.delete(id);
      return next;
    });

  const go = (row: TreeRow) => {
    setActive(row.id);
    void flyTo({ world: "main", id: row.id });
    // In a narrow Side Bar the tree lies over the map: get out of the way of the file.
    if (inSidebar() && window.innerWidth <= 760 && snap?.nodes[row.id]?.kind === "file") updateSettings({ tree: false });
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!rows.length) return;
    const i = active !== null ? (index.get(active) ?? 0) : -1;
    const row = rows[Math.max(0, i)];
    const move = (j: number) => setActive(rows[Math.max(0, Math.min(rows.length - 1, j))].id);
    switch (e.key) {
      case "ArrowDown":
        move(i + 1);
        break;
      case "ArrowUp":
        move(i - 1);
        break;
      case "Home":
        move(0);
        break;
      case "End":
        move(rows.length - 1);
        break;
      case "PageDown":
        move(i + Math.floor(viewH / ROW_H));
        break;
      case "PageUp":
        move(i - Math.floor(viewH / ROW_H));
        break;
      case "ArrowRight":
        if (row.node.kind === "dir" && !row.open) toggle(row.id, true);
        else if (row.open) move(i + 1);
        break;
      case "ArrowLeft":
        if (row.open && !filter) toggle(row.id, false);
        else if (row.node.parent && row.node.parent !== snap.rootId) setActive(row.node.parent);
        break;
      case "Enter":
      case " ":
        go(row);
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  const onResizeStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = width;
    let w = w0;
    const onMove = (ev: PointerEvent) => {
      w = Math.max(MIN_W, Math.min(MAX_W, w0 + ev.clientX - x0));
      setDragW(w);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setDragW(null);
      updateSettings({ treeWidth: w });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN);
  const colors = PALETTES[palette].status;
  const rootNode = snap.nodes[snap.rootId];

  return (
    <aside className="file-tree" style={{ width: dragW ?? width }} aria-label="Files" data-testid="file-tree">
      <div className="file-tree-head">
        <span className="file-tree-title" title={main.root}>
          {rootNode?.name ?? "Repository"}
        </span>
        <span className="muted small">{rootNode?.fileCount.toLocaleString()} files</span>
        {expanded.size > 0 && !filter && (
          <button className="icon-btn" onClick={() => setExpanded(new Set())} title="Collapse all" aria-label="Collapse all">
            ⊟
          </button>
        )}
      </div>
      <input
        className="file-tree-filter"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setFilter("");
          else if (e.key === "ArrowDown") {
            e.preventDefault();
            listRef.current?.focus();
            if (rows.length) setActive(rows[0].id);
          }
        }}
        placeholder="Filter files"
        aria-label="Filter files"
        spellCheck={false}
      />
      <div
        ref={listRef}
        className="file-tree-list"
        role="tree"
        aria-label={`${rootNode?.name ?? "Repository"} files`}
        tabIndex={0}
        aria-activedescendant={active && index.has(active) ? `tree-${active}` : undefined}
        onKeyDown={onKey}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        onMouseLeave={() => setHover(null)}
      >
        {rows.length === 0 && <p className="muted small file-tree-empty">{filter ? "No files match." : "This folder is empty."}</p>}
        <div style={{ height: rows.length * ROW_H, position: "relative" }}>
          {rows.slice(first, last).map((row, k) => {
            const i = first + k;
            const n = row.node;
            const isDir = n.kind === "dir";
            const st = live ? statuses.get(row.id) : undefined;
            const mark = main.marks?.get(row.id);
            const changed = counts.get(row.id);
            const cls = [
              "tree-row",
              row.id === selectedId ? "selected" : "",
              row.id === active ? "active" : "",
              hover?.world === "main" && hover.id === row.id ? "hovered" : "",
              n.ignored ? "fog" : "",
              st === "deleted" || mark === "removed" ? "gone" : "",
            ].join(" ");
            return (
              <div
                key={row.id}
                id={`tree-${row.id}`}
                className={cls}
                role="treeitem"
                aria-level={row.depth + 1}
                aria-expanded={isDir ? row.open : undefined}
                aria-selected={row.id === selectedId}
                data-path={n.path}
                style={{
                  top: i * ROW_H,
                  height: ROW_H,
                  paddingLeft: 6 + row.depth * 14,
                }}
                title={n.path}
                onMouseEnter={() => setHover({ world: "main", id: row.id })}
                onClick={() => {
                  if (isDir && !filter) toggle(row.id);
                  go(row);
                }}
                onDoubleClick={() => !isDir && void openInEditor(n.path)}
              >
                <span
                  className={`twisty ${isDir ? "" : "leaf"}`}
                  onClick={(e) => {
                    if (!isDir || filter) return;
                    e.stopPropagation();
                    toggle(row.id);
                  }}
                >
                  {isDir ? (row.open ? "▾" : "▸") : ""}
                </span>
                <span className="tree-icon" aria-hidden>
                  {isDir ? (row.open ? "📂" : "📁") : "📄"}
                </span>
                <span className="tree-name">{n.name}</span>
                {isDir && changed ? (
                  <span className="tree-badge" title={`${changed} changed file${changed === 1 ? "" : "s"}`}>
                    {changed}
                  </span>
                ) : null}
                {!isDir && st && st !== "clean" && (
                  <span className="tree-status" style={{ color: colors[st] }} title={st}>
                    {STATUS_LETTER[st]}
                  </span>
                )}
                {mark && (
                  <span className="tree-status" style={{ color: MARK_COLOR[mark] }} title={mark}>
                    {MARK_LETTER[mark]}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="file-tree-resize" onPointerDown={onResizeStart} role="separator" aria-orientation="vertical" aria-label="Resize file tree" />
    </aside>
  );
}
