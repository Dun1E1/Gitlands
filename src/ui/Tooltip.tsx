import { useEffect, useRef } from "react";
import { useApp } from "../store";
import { pointer } from "../world/pointer";
import { fmtBytes, relTime } from "./hooks";

/** Hover tooltip: name, path, size, lines, language, last commit. */
export function Tooltip() {
  const hover = useApp((s) => s.hover);
  const worlds = useApp((s) => s.worlds);
  const history = useApp((s) => s.history);
  const el = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const off = pointer.on(() => {
      if (el.current) el.current.style.transform = `translate(${pointer.x + 16}px, ${pointer.y + 16}px)`;
    });
    return () => {
      off();
    };
  }, []);

  const w = hover ? worlds.find((x) => x.id === hover.world) : undefined;
  const n = hover && w ? w.snapshot.nodes[hover.id] : undefined;
  if (!n) return null;
  const last = (w?.kind === "main" ? history?.nodes[n.id]?.lastCommit : undefined) ?? n.lastCommit;
  return (
    <div className="tooltip" ref={el} style={{ transform: `translate(${pointer.x + 16}px, ${pointer.y + 16}px)` }} role="tooltip">
      <strong>{n.name}</strong>
      <div className="mono small">{n.path}</div>
      <div className="small">
        {fmtBytes(n.bytes)}
        {n.lines != null && ` · ${n.lines.toLocaleString()} lines`}
        {n.kind === "dir" && ` · ${n.fileCount} files`}
        {n.language && ` · ${n.language}`}
      </div>
      {last && (
        <div className="small muted">
          {last.summary} — {last.author}, {relTime(last.date)}
        </div>
      )}
    </div>
  );
}
