import { useEffect, useLayoutEffect, useRef } from "react";
import { useApp } from "../store";
import { dirIdOf } from "../world/colors";
import { pointer } from "../world/pointer";
import { ROUTE_COLORS, type Route } from "../world/routes";
import { fmtBytes, relTime } from "./hooks";

/** What a trade route carries: from → to, and its busiest imports. */
function RouteInfo({ route, name }: { route: Route; name: (id: string) => string }) {
  const top = [...route.edges].sort((a, b) => b.count - a.count).slice(0, 3);
  const plural = (n: number) => `${n.toLocaleString()} import${n === 1 ? "" : "s"}`;
  return (
    <div data-testid="route-tooltip">
      <strong>
        <i className="swatch" style={{ background: ROUTE_COLORS[route.role] }} /> {name(route.from.id)} → {name(route.to.id)}
      </strong>
      <div className="small">
        {plural(route.count)}
        {route.back > 0 && ` · ${route.back.toLocaleString()} the other way`}
      </div>
      {top.map((e) => (
        <div key={`${e.from}>${e.to}`} className="mono small">
          {e.from} → {e.to}
        </div>
      ))}
      {route.edges.length > top.length && <div className="small muted">and {route.edges.length - top.length} more</div>}
    </div>
  );
}

/** Next to the pointer, but inside the map (the Side Bar is narrow). */
function place(el: HTMLElement) {
  const box = el.parentElement;
  const x = Math.max(4, Math.min(pointer.x + 16, (box?.clientWidth ?? Infinity) - el.offsetWidth - 4));
  const below = pointer.y + 16;
  const y = box && below + el.offsetHeight > box.clientHeight ? Math.max(4, pointer.y - el.offsetHeight - 10) : below;
  el.style.transform = `translate(${x}px, ${y}px)`;
}

/** Hover tooltip: name, path, size, lines, language, last commit. */
export function Tooltip() {
  const hover = useApp((s) => s.hover);
  const route = useApp((s) => s.hoverRoute);
  const worlds = useApp((s) => s.worlds);
  const history = useApp((s) => s.history);
  const el = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const off = pointer.on(() => {
      if (el.current) place(el.current);
    });
    return () => {
      off();
    };
  }, []);

  // Other contents have another size.
  useLayoutEffect(() => {
    if (el.current) place(el.current);
  });

  const main = worlds.find((x) => x.kind === "main");
  if (route && main) {
    return (
      <div className="tooltip" ref={el} role="tooltip">
        <RouteInfo route={route} name={(id) => main.snapshot.nodes[dirIdOf(id)]?.name ?? "?"} />
      </div>
    );
  }
  const w = hover ? worlds.find((x) => x.id === hover.world) : undefined;
  const n = hover && w ? w.snapshot.nodes[hover.id] : undefined;
  if (!n) return null;
  const last = (w?.kind === "main" ? history?.nodes[n.id]?.lastCommit : undefined) ?? n.lastCommit;
  return (
    <div className="tooltip" ref={el} role="tooltip">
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
