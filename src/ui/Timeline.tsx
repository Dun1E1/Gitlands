/** Bottom bar: time-travel slider through history, and the branch compare picker. */
import { useEffect, useRef, useState } from "react";
import { useApp } from "../store";
import { fmtDate } from "./hooks";

export function Timeline() {
  const timeline = useApp((s) => s.timeline);
  const timeIndex = useApp((s) => s.timeIndex);
  const setTimeIndex = useApp((s) => s.setTimeIndex);
  const compare = useApp((s) => s.compare);
  const refs = useApp((s) => s.refs);
  const startCompare = useApp((s) => s.startCompare);
  const stopCompare = useApp((s) => s.stopCompare);
  const head = useApp((s) => s.live?.head.branch ?? "HEAD");
  const [showCompare, setShowCompare] = useState(false);
  const [base, setBase] = useState("");
  const [target, setTarget] = useState("");
  const [draft, setDraft] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!base && refs.length) setBase(refs.find((r) => r.name === "main" || r.name === "master")?.name ?? refs[0].name);
    if (!target && refs.length) setTarget(head);
  }, [refs, base, target, head]);

  if (timeline.length === 0 && refs.length === 0) return null;
  const idx = draft ?? timeIndex ?? timeline.length - 1;
  const c = timeline[Math.max(0, Math.min(timeline.length - 1, idx))];

  const scrub = (i: number) => {
    setDraft(i);
    if (timer.current) clearTimeout(timer.current);
    // Debounced so dragging stays smooth; snapshots at commits are cached.
    timer.current = setTimeout(() => {
      setDraft(null);
      void setTimeIndex(i);
    }, 90);
  };

  return (
    <footer className="timeline" aria-label="Time travel">
      {compare ? (
        <div className="compare-active">
          <span>
            Comparing <b>{compare.base}</b> … <b>{compare.head}</b>: <span className="pill add">+{compare.result.added.length}</span>{" "}
            <span className="pill mod">~{compare.result.modified.length}</span> <span className="pill del">−{compare.result.removed.length}</span>
          </span>
          <button className="btn" onClick={stopCompare}>
            Back to now
          </button>
        </div>
      ) : (
        <>
          <button className={`btn ${timeIndex === null ? "on" : ""}`} onClick={() => void setTimeIndex(null)} title="The live working tree">
            ● Now
          </button>
          {timeline.length > 1 && (
            <input
              type="range"
              aria-label="Commit history"
              min={0}
              max={timeline.length - 1}
              value={idx}
              onChange={(e) => scrub(Number(e.target.value))}
              data-testid="timeline-slider"
            />
          )}
          {c && (
            <span className="commit-info" title={c.sha}>
              {timeIndex === null && draft === null ? (
                <span className="muted">Live working tree</span>
              ) : (
                <>
                  <span className="mono">{c.sha.slice(0, 7)}</span> {c.summary} <small>· {fmtDate(c.date)}</small>
                </>
              )}
            </span>
          )}
          {refs.length > 1 && (
            <button className="btn" onClick={() => setShowCompare((v) => !v)} title="Compare branches">
              ⇄ Compare
            </button>
          )}
        </>
      )}
      {showCompare && !compare && (
        <div className="compare-picker">
          <select value={base} onChange={(e) => setBase(e.target.value)} aria-label="Base">
            {refs.map((r) => (
              <option key={r.kind + r.name} value={r.name}>
                {r.name}
              </option>
            ))}
          </select>
          <span>…</span>
          <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Head">
            {refs.map((r) => (
              <option key={r.kind + r.name} value={r.name}>
                {r.name}
              </option>
            ))}
          </select>
          <button
            className="btn primary"
            onClick={() => {
              setShowCompare(false);
              void startCompare(base, target);
            }}
          >
            Compare
          </button>
        </div>
      )}
    </footer>
  );
}
