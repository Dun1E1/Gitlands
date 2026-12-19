/** The 🧭 tour menu, and the guide's speech bubble that rides above the tour bus. */
import { useEffect, useLayoutEffect, useRef } from "react";
import { useApp } from "../store";
import { skipDrive, tourView } from "../world/TourBus";
import { useFrameValue } from "./hooks";

export function ToursMenu() {
  const open = useApp((s) => s.toursOpen);
  const tours = useApp((s) => s.tours);
  const warnings = useApp((s) => s.tourWarnings);
  const setOpen = useApp((s) => s.setToursOpen);
  const start = useApp((s) => s.startTour);
  if (!open) return null;
  const fromFile = tours.some((t) => t.source === "file");
  return (
    <div className="panel tours-menu" role="dialog" aria-label="Tours" data-testid="tours-menu">
      <div className="panel-head">
        <h2>🧭 Tours</h2>
        <button className="close" onClick={() => void setOpen(false)} aria-label="Close">
          ×
        </button>
      </div>
      {tours.length === 0 ? (
        <p className="muted">
          <span className="spinner" /> Planning the route…
        </p>
      ) : (
        <ul className="tour-list">
          {tours.map((t) => (
            <li key={t.id}>
              <button className="tour-pick" onClick={() => start(t.id)} data-testid={`tour-${t.id}`}>
                <strong>
                  {t.source === "file" ? "📄 " : "🚌 "}
                  {t.name}
                </strong>
                {t.description && <span>{t.description}</span>}
                <small>
                  {t.stops.length} stops{t.source === "file" ? " · from .gitlands.yml" : ""}
                </small>
              </button>
            </li>
          ))}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul className="tour-warnings" data-testid="tour-warnings">
          {warnings.map((w) => (
            <li key={w}>⚠ {w}</li>
          ))}
        </ul>
      )}
      {tours.length > 0 && !fromFile && (
        <p className="muted small">
          Write your own tours in a <code>.gitlands.yml</code> file at the root of the repo (a list of <code>tours</code>, each with a <code>name</code> and{" "}
          <code>stops</code> of <code>path</code> + <code>note</code>).
        </p>
      )}
    </div>
  );
}

/** The guide: where the bus is going, or what this stop is, with the controls. */
export function TourGuide() {
  const tour = useApp((s) => s.tour);
  const go = useApp((s) => s.tourGo);
  const end = useApp((s) => s.endTour);
  const state = useFrameValue(() => `${tourView.stop}|${tourView.driving ? 1 : 0}`);
  const ref = useRef<HTMLDivElement>(null);
  const driving = state.endsWith("|1");

  const index = tour?.index ?? 0;
  const count = tour?.tour.stops.length ?? 0;
  const next = () => {
    if (tourView.driving) skipDrive();
    else if (index + 1 < count) go(index + 1);
    else end();
  };
  const prev = () => {
    if (index > 0) go(index - 1);
  };

  // Keys while touring: ←/→ stops, Esc ends. Captured first, so the map doesn't pan.
  useEffect(() => {
    if (!tour) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") prev();
      else if (e.key === "Escape") end();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  // Above the bus once it has parked (kept inside the map). While it drives, and when it's
  // off-screen, docked at the bottom, so Skip and Prev hold still under the pointer.
  useLayoutEffect(() => {
    if (!tour) return;
    let raf = 0;
    const place = () => {
      const el = ref.current;
      const stage = el?.parentElement;
      if (el && stage) {
        const W = stage.clientWidth;
        const H = stage.clientHeight;
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        let x: number;
        let y: number;
        let below = false;
        const docked = !tourView.onScreen || tourView.driving;
        if (!docked) {
          x = tourView.x - w / 2;
          y = tourView.y - h - 16;
          if (y < 8) {
            y = tourView.y + 40;
            below = true;
          }
        } else {
          x = (W - w) / 2;
          y = H - h - 70;
        }
        x = Math.min(Math.max(8, x), Math.max(8, W - w - 8));
        y = Math.min(Math.max(8, y), Math.max(8, H - h - 8));
        el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
        el.classList.toggle("below", below);
        el.classList.toggle("docked", docked);
        const tail = Math.min(Math.max(tourView.x - x, 18), w - 18);
        el.style.setProperty("--tail", `${Math.round(tail)}px`);
      }
      raf = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(raf);
  }, [tour]);

  if (!tour) return null;
  const stop = tour.tour.stops[index];
  const last = index + 1 >= count;
  return (
    <div className="tour-guide" ref={ref} role="region" aria-label="Tour guide" aria-live="polite" data-testid="tour-guide">
      <div className="tour-head">
        <span>
          🚌 Stop {index + 1} of {count} · {tour.tour.name}
        </span>
        <button className="close" onClick={end} aria-label="End the tour" title="End the tour (Esc)">
          ×
        </button>
      </div>
      {driving ? (
        <p className="tour-driving">
          Next stop: <strong>{stop.title}</strong>…
        </p>
      ) : (
        <>
          <h3 data-testid="tour-title">{stop.title}</h3>
          {stop.path && <div className="mono path">{stop.path}</div>}
          {stop.note && <p>{stop.note}</p>}
        </>
      )}
      <div className="tour-controls">
        <button className="btn" onClick={prev} disabled={index === 0} title="Previous stop (←)">
          ◀ Prev
        </button>
        <button className="btn primary" onClick={next} title={driving ? "Skip to the stop (→)" : last ? "End the tour" : "Next stop (→)"} data-testid="tour-next">
          {driving ? "Skip ▶▶" : last ? "Finish ✓" : "Next ▶"}
        </button>
      </div>
    </div>
  );
}
