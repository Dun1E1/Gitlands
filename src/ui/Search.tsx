/** Fast travel (Ctrl/Cmd+K): fuzzy search files and folders, fly there and drop a pin. */
import { useEffect, useMemo, useRef, useState } from "react";
import { fuzzySearch } from "../lib/fuzzy";
import type { MapNode } from "../lib/types";
import { useApp } from "../store";

function Highlighted({ text, hits }: { text: string; hits: number[] }) {
  const set = new Set(hits);
  return (
    <>
      {[...text].map((ch, i) =>
        set.has(i) ? (
          <mark key={i}>{ch}</mark>
        ) : (
          <span key={i}>{ch}</span>
        ),
      )}
    </>
  );
}

export function Search() {
  const open = useApp((s) => s.searchOpen);
  const setOpen = useApp((s) => s.setSearchOpen);
  const worlds = useApp((s) => s.worlds);
  const flyTo = useApp((s) => s.flyTo);
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!useApp.getState().searchOpen);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        const st = useApp.getState();
        st.updateSettings({ tree: !st.settings.tree });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);

  useEffect(() => {
    if (open) {
      setQ("");
      setIdx(0);
      setTimeout(() => input.current?.focus(), 0);
    }
  }, [open]);

  const main = worlds.find((w) => w.kind === "main");
  const all = useMemo(() => (main ? Object.values(main.snapshot.nodes).filter((n) => n.path !== "") : []), [main]);
  const results = useMemo(() => (q.trim() ? fuzzySearch(q, all, (n: MapNode) => n.path, 40) : []), [q, all]);

  if (!open || !main) return null;

  const go = (n: MapNode) => {
    setOpen(false);
    void flyTo({ world: "main", id: n.id }, { pin: true });
  };

  return (
    <div className="modal-backdrop" onMouseDown={() => setOpen(false)}>
      <div className="search" role="dialog" aria-label="Fast travel" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={input}
          data-testid="search-input"
          value={q}
          placeholder="Fast travel to a file or folder…"
          onChange={(e) => {
            setQ(e.target.value);
            setIdx(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false);
            else if (e.key === "ArrowDown") {
              e.preventDefault();
              setIdx((i) => Math.min(results.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setIdx((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter" && results[idx]) go(results[idx].item);
          }}
          aria-activedescendant={results[idx] ? `sr-${results[idx].item.id}` : undefined}
        />
        <ul className="results" role="listbox">
          {results.map((r, i) => (
            <li
              key={r.item.id}
              id={`sr-${r.item.id}`}
              role="option"
              aria-selected={i === idx}
              className={i === idx ? "active" : ""}
              onMouseEnter={() => setIdx(i)}
              onClick={() => go(r.item)}
              data-testid="search-result"
            >
              <span className="kind">{r.item.kind === "dir" ? "🏞" : r.item.kind === "submodule" ? "🏝" : "🏠"}</span>
              <span className="path">
                <Highlighted text={r.item.path} hits={r.match.hits} />
              </span>
            </li>
          ))}
          {q.trim() && results.length === 0 && <li className="empty">No place called “{q}” on this map.</li>}
        </ul>
      </div>
    </div>
  );
}
