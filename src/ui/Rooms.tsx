/**
 * The side panel's "Rooms" section for a file: go inside its building, and its outline
 * (classes, functions, methods). Hovering an entry lights its room up on the floor plan; a
 * click opens its code in the viewer.
 */
import { useEffect } from "react";
import { currentRev, symbolsKey, useApp, type Sel } from "../store";
import { KIND_LABELS, flatOutline } from "../world/rooms";

const SHOWN = 80;

export function RoomsSection({ sel, path }: { sel: Sel; path: string }) {
  const rev = useApp(currentRev);
  const got = useApp((s) => s.symbols[symbolsKey(rev, path)]);
  const ranges = useApp((s) => (rev ? undefined : s.roomChanges[path]));
  const inside = useApp((s) => s.interior?.id === sel.id && s.interior.world === sel.world);
  const focus = useApp((s) => (s.roomFocus?.path === path ? s.roomFocus.key : null));
  const { loadSymbols, enterInterior, exitInterior, openViewer, setRoomFocus } = useApp.getState();

  useEffect(() => {
    void loadSymbols(path);
  }, [path, rev, got, loadSymbols]);

  const outline = typeof got === "object" ? flatOutline(got.symbols, 2) : [];
  const touched = (start: number, end: number) => !!ranges?.some(([a, b]) => a <= end && b >= start);

  return (
    <section className="rooms" data-testid="rooms-section">
      <h3>
        🚪 Rooms {outline.length > 0 && <small>{outline.length}</small>}
      </h3>
      <div className="actions">
        {inside ? (
          <button className="btn" onClick={exitInterior} data-testid="go-outside" title="Esc">
            🚶 Step outside
          </button>
        ) : (
          <button className="btn primary" onClick={() => void enterInterior(sel)} data-testid="go-inside" title="Double-click the building, or press Enter">
            🚪 Go inside
          </button>
        )}
      </div>
      {(got === undefined || got === "loading") && <p className="muted">Drawing the floor plan…</p>}
      {got === "error" && <p className="muted">Couldn't read this file.</p>}
      {typeof got === "object" && !got.language && <p className="muted">There's no floor plan for this kind of file.</p>}
      {typeof got === "object" && got.language && !outline.length && <p className="muted">No classes or functions in here: one big open room.</p>}
      {outline.length > 0 && (
        <ul className="outline" data-testid="rooms-outline" onPointerLeave={() => setRoomFocus(null)}>
          {outline.slice(0, SHOWN).map(({ key, symbol: s, depth }) => (
            <li key={key} style={{ paddingLeft: depth * 14 }}>
              <button
                className={`link room-item ${focus === key ? "on" : ""}`}
                onPointerEnter={() => setRoomFocus({ path, key })}
                onClick={() => {
                  setRoomFocus({ path, key });
                  openViewer(path, { lines: [s.startLine, s.endLine] });
                }}
                title={`${KIND_LABELS[s.kind]} ${s.name}, lines ${s.startLine}–${s.endLine}`}
                data-testid="room-item"
              >
                <i className={`kind kind-${s.kind}`}>{KIND_LABELS[s.kind]}</i> <span className="mono">{s.name}</span>
                {touched(s.startLine, s.endLine) && (
                  <span className="edited" title="Has uncommitted changes">
                    ✎
                  </span>
                )}
              </button>
              <small className="lines">{s.endLine - s.startLine + 1}</small>
            </li>
          ))}
          {outline.length > SHOWN && <li className="muted">and {outline.length - SHOWN} more</li>}
        </ul>
      )}
    </section>
  );
}
