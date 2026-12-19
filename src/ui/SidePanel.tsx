/** Details + actions for the selected file or folder, with lazy file history. */
import { BUILDING_LABEL, buildingType, biomeOf, BIOME_LABEL } from "../lib/classify";
import { PullsSection } from "./Pulls";
import { authorColor } from "../lib/palette";
import { nodeId } from "../lib/hash";
import { useApp } from "../store";
import { neighbors, type Neighbor } from "../world/routes";
import { hasInterior } from "../world/rooms";
import { NotesSection } from "./Notes";
import { RoomsSection } from "./Rooms";
import { fmtBytes, fmtDate, relTime } from "./hooks";

const SHOWN = 8;

/** One "Uses" / "Used by" list; each entry flies to that file or folder. */
function RouteList({ title, items, testid }: { title: string; items: Neighbor[]; testid: string }) {
  const flyTo = useApp((s) => s.flyTo);
  if (!items.length) return null;
  return (
    <div className="route-list" data-testid={testid}>
      <h4>
        {title} <small>{items.length}</small>
      </h4>
      <ul>
        {items.slice(0, SHOWN).map((n) => (
          <li key={n.path}>
            <button className="link mono" title={n.path} onClick={() => void flyTo({ world: "main", id: nodeId(n.path) })}>
              {n.path.split("/").pop()}
              <small> {n.path.includes("/") ? n.path.slice(0, n.path.lastIndexOf("/")) : ""}</small>
            </button>
            {n.count > 1 && <small className="count">×{n.count}</small>}
          </li>
        ))}
        {items.length > SHOWN && <li className="muted">and {items.length - SHOWN} more</li>}
      </ul>
    </div>
  );
}

const STATUS_TEXT: Record<string, string> = {
  modified: "🏗 Modified (scaffolding)",
  staged: "🚩 Staged (flag)",
  untracked: "📐 Untracked (blueprint)",
  deleted: "🪧 Deleted (for sale)",
  conflicted: "🎈 Conflicted (warning balloon)",
  renamed: "🪧 Renamed",
};

export function SidePanel() {
  const s = useApp();
  const sel = s.selection;
  if (!sel) return null;
  const w = s.worlds.find((x) => x.id === sel.world);
  const node = w?.snapshot.nodes[sel.id];
  if (!w || !node) return null;
  const hist = w.kind === "main" ? s.history?.nodes[node.id] : undefined;
  const status = w.kind === "main" ? s.statuses.get(node.id) : undefined;
  const mark = w.marks?.get(node.id);
  const details = node.kind === "file" ? s.fileDetails[node.path] : undefined;
  const isFile = node.kind !== "dir";
  // Imports describe the working tree: only meaningful for the live main island.
  const routes = s.deps && w.kind === "main" && s.timeIndex === null && !s.compare && node.path ? neighbors(s.deps.edges, { path: node.path, isDir: node.kind === "dir" }) : null;
  // Light Git actions: live main island only (not while time travelling or comparing).
  const gitLive = w.kind === "main" && s.timeIndex === null && !s.compare;
  const entry = gitLive && isFile ? s.changes.find((c) => c.path === node.path) : undefined;
  const inside = gitLive && !isFile ? s.changes.filter((c) => !node.path || c.path.startsWith(node.path + "/")) : [];
  const canView = node.kind === "file" && w.kind === "main" && status !== "deleted" && mark !== "removed";
  const copy = () => navigator.clipboard?.writeText(node.path).catch(() => {});

  return (
    <aside className="panel side" aria-label="Details" data-testid="side-panel">
      <div className="panel-head">
        <h2 title={node.path}>
          {node.kind === "dir" ? "🏞" : node.kind === "submodule" ? "🏝" : "🏠"} {node.name || "(root)"}
        </h2>
        <button className="close" onClick={() => s.select(null)} aria-label="Close">
          ×
        </button>
      </div>
      <div className="path mono">{node.path || "/"}</div>
      <dl className="facts">
        {isFile ? (
          <>
            <dt>Building</dt>
            <dd>{BUILDING_LABEL[buildingType(node)]}</dd>
          </>
        ) : (
          <>
            <dt>Biome</dt>
            <dd>{BIOME_LABEL[biomeOf(node.language, node.ignored)]}</dd>
            <dt>Files</dt>
            <dd>{node.fileCount.toLocaleString()}</dd>
          </>
        )}
        <dt>Size</dt>
        <dd>
          {fmtBytes(node.bytes)}
          {node.lines != null && ` · ${node.lines.toLocaleString()} lines`}
        </dd>
        {node.language && (
          <>
            <dt>Language</dt>
            <dd>{node.language}</dd>
          </>
        )}
        {(status || mark) && (
          <>
            <dt>Status</dt>
            <dd>{mark ? `${mark} (compared)` : STATUS_TEXT[status!] ?? status}</dd>
          </>
        )}
        {hist?.lastCommit && (
          <>
            <dt>Last commit</dt>
            <dd>
              <span className="mono">{hist.lastCommit.sha.slice(0, 7)}</span> {hist.lastCommit.summary}
              <br />
              <small>
                {hist.lastCommit.author} · {relTime(hist.lastCommit.date)}
              </small>
            </dd>
          </>
        )}
        {hist && (
          <>
            <dt>Activity</dt>
            <dd>
              {hist.churn} commit{hist.churn === 1 ? "" : "s"} in the last {s.history?.sinceDays} days
            </dd>
          </>
        )}
        {hist && hist.topAuthors.length > 0 && (
          <>
            <dt>Villagers</dt>
            <dd className="authors">
              {hist.topAuthors.map((a) => (
                <span key={a.name} className="author">
                  <i style={{ background: authorColor(a.name) }} /> {a.name} <small>{Math.round(a.share * 100)}%</small>
                </span>
              ))}
            </dd>
          </>
        )}
      </dl>
      <div className="actions">
        {canView && (
          <button className="btn primary" onClick={() => s.openViewer(node.path)} data-testid="view-file">
            👁 View
          </button>
        )}
        {node.kind !== "dir" && (
          <button className="btn" onClick={() => void s.openInEditor(node.path)}>
            ✏️ Open in editor
          </button>
        )}
        <button className="btn" onClick={() => void s.reveal(node.path)}>
          📁 Reveal
        </button>
        <button className="btn" onClick={copy}>
          📋 Copy path
        </button>
        <button className="btn" onClick={() => void s.flyTo(sel)}>
          🛫 Fly here
        </button>
        {node.kind === "submodule" && (
          <button className="btn" onClick={() => void s.openRepo(`${w.root}/${node.path}`, { push: true })}>
            🌉 Cross the bridge
          </button>
        )}
      </div>
      {(entry || inside.length > 0) && (
        <section className="git-actions" data-testid="git-actions">
          <h3>⎇ Git</h3>
          {entry ? (
            <div className="actions">
              {entry.unstaged && (
                <button className="btn" onClick={() => void s.stagePaths([node.path])} data-testid="stage" title="git add">
                  {entry.status === "conflicted" ? "✔ Mark resolved" : "＋ Stage"}
                </button>
              )}
              {entry.staged && (
                <button className="btn" onClick={() => void s.unstagePaths([node.path])} data-testid="unstage" title="git restore --staged (your edits are kept)">
                  － Unstage
                </button>
              )}
              <button className="btn" onClick={() => s.openViewer(node.path, { tab: "diff" })} data-testid="view-diff">
                ± View changes
              </button>
            </div>
          ) : (
            <>
              <p className="muted">
                {inside.length} changed file{inside.length === 1 ? "" : "s"} in here{inside.some((c) => c.staged) ? ` · ${inside.filter((c) => c.staged).length} staged` : ""}.
              </p>
              <div className="actions">
                {inside.some((c) => c.unstaged) && (
                  <button className="btn" onClick={() => void s.stagePaths([node.path])} data-testid="stage-all">
                    ＋ Stage all here
                  </button>
                )}
                {inside.some((c) => c.staged) && (
                  <button className="btn" onClick={() => void s.unstagePaths([node.path])} data-testid="unstage-all">
                    － Unstage all here
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      )}
      {canView && hasInterior(node.path) && <RoomsSection sel={sel} path={node.path} />}
      {w.kind === "main" && <PullsSection path={node.path} isDir={node.kind === "dir"} />}
      {w.kind === "main" && <NotesSection path={node.path} isDir={node.kind === "dir"} />}
      {routes && (
        <section className="routes" data-testid="trade-routes">
          <h3>🛤 Trade routes</h3>
          {routes.uses.length + routes.usedBy.length === 0 ? (
            <p className="muted">{isFile ? "No imports to or from other files here." : "No imports cross this border."}</p>
          ) : (
            <>
              <RouteList title="Uses" items={routes.uses} testid="routes-uses" />
              <RouteList title="Used by" items={routes.usedBy} testid="routes-used-by" />
            </>
          )}
        </section>
      )}
      {node.kind === "file" && (
        <section className="history">
          <h3>History</h3>
          {details === "loading" && <p className="muted">Reading the town records…</p>}
          {details === "error" && <p className="muted">No history (untracked?)</p>}
          {details && typeof details === "object" && (
            <>
              {details.blameSummary.length > 0 && (
                <div className="blame">
                  {details.blameSummary.map((a) => (
                    <div key={a.name} className="bar" title={`${a.name}: ${Math.round(a.share * 100)}% of lines`} style={{ flex: a.share, background: authorColor(a.name) }} />
                  ))}
                </div>
              )}
              <ul className="commits">
                {details.lastCommits.map((c) => (
                  <li key={c.sha}>
                    <span className="mono">{c.sha.slice(0, 7)}</span> {c.summary}
                    <small>
                      {" "}
                      — {c.author}, {fmtDate(c.date)}
                    </small>
                  </li>
                ))}
                {details.lastCommits.length === 0 && <li className="muted">No commits yet.</li>}
              </ul>
            </>
          )}
        </section>
      )}
    </aside>
  );
}
