/** Changes list, recent commits feed + villagers, legend, settings. */
import { useState } from "react";
import { inEditorHost } from "../lib/host";
import { BIOME_LABEL, BUILDING_LABEL, BUILDING_TYPES, type Biome } from "../lib/classify";
import { authorColor, PALETTES } from "../lib/palette";
import type { StatusEntry } from "../lib/types";
import { useApp } from "../store";
import { DEFAULT_EXCLUDED } from "../store/settings";
import { quality } from "../world/Quality";
import { KIND_LABELS, ROOM_COLORS } from "../world/rooms";
import { ROUTE_COLORS } from "../world/routes";
import { relTime, useFrameValue } from "./hooks";
import { UpdateSettings } from "./Updates";

const STATUS_ICON: Record<string, string> = { modified: "🏗", staged: "🚩", untracked: "📐", deleted: "🪧", conflicted: "🎈", renamed: "↪" };

function Panel({ title, children, testid }: { title: string; children: React.ReactNode; testid?: string }) {
  const setPanel = useApp((s) => s.setPanel);
  return (
    <aside className="panel left" aria-label={title} data-testid={testid}>
      <div className="panel-head">
        <h2>{title}</h2>
        <button className="close" onClick={() => setPanel("none")} aria-label="Close">
          ×
        </button>
      </div>
      {children}
    </aside>
  );
}

export function ChangesPanel() {
  const changes = useApp((s) => s.changes);
  const flyTo = useApp((s) => s.flyTo);
  const stage = useApp((s) => s.stagePaths);
  const unstage = useApp((s) => s.unstagePaths);
  const openViewer = useApp((s) => s.openViewer);
  const live = useApp((s) => s.timeIndex === null && !s.compare);
  // A partly staged file is in both lists, like `git status`.
  const staged = changes.filter((c) => c.staged);
  const unstaged = changes.filter((c) => c.unstaged);
  const row = (c: StatusEntry, isStaged: boolean) => (
    <li key={c.path} className="change-row" data-testid={`change-${isStaged ? "staged" : "unstaged"}`}>
      <span className="st" title={c.status}>
        {STATUS_ICON[c.status] ?? "•"}
      </span>
      <button className="link mono" onClick={() => void flyTo({ world: "main", id: c.id }, { pin: true })} title={`${c.path} (${c.status}) — fly there`}>
        {c.path.slice(c.path.lastIndexOf("/") + 1)}
        <small> {c.path.includes("/") ? c.path.slice(0, c.path.lastIndexOf("/")) : ""}</small>
      </button>
      <span className="row-actions">
        <button className="icon-btn" onClick={() => openViewer(c.path, { tab: "diff", staged: isStaged })} title="View changes" aria-label={`View changes to ${c.path}`}>
          ±
        </button>
        {live &&
          (isStaged ? (
            <button className="icon-btn" onClick={() => void unstage([c.path])} title="Unstage (your edits are kept)" aria-label={`Unstage ${c.path}`}>
              －
            </button>
          ) : (
            <button className="icon-btn" onClick={() => void stage([c.path])} title={c.status === "conflicted" ? "Mark resolved (stage)" : "Stage"} aria-label={`Stage ${c.path}`}>
              ＋
            </button>
          ))}
      </span>
    </li>
  );
  return (
    <Panel title="Changes" testid="changes-panel">
      {changes.length === 0 && <p className="muted">All quiet in the village — no changes.</p>}
      {staged.length > 0 && (
        <section>
          <h3 className="changes-head">
            🚩 Staged <small>({staged.length})</small>
            {live && (
              <button className="btn small" onClick={() => void unstage(staged.map((c) => c.path))}>
                Unstage all
              </button>
            )}
          </h3>
          <ul className="list">{staged.map((c) => row(c, true))}</ul>
        </section>
      )}
      {unstaged.length > 0 && (
        <section>
          <h3 className="changes-head">
            🏗 Changes <small>({unstaged.length})</small>
            {live && (
              <button className="btn small" onClick={() => void stage(unstaged.map((c) => c.path))}>
                Stage all
              </button>
            )}
          </h3>
          <ul className="list">{unstaged.map((c) => row(c, false))}</ul>
        </section>
      )}
      {changes.length > 0 && <p className="muted small">Staging only prepares a commit: commit from your usual Git tool.</p>}
    </Panel>
  );
}

export function CommitsPanel() {
  const history = useApp((s) => s.history);
  const highlight = useApp((s) => s.highlight);
  const highlightCommit = useApp((s) => s.highlightCommit);
  const villagers = useApp((s) => s.settings.villagers);
  const updateSettings = useApp((s) => s.updateSettings);
  return (
    <Panel title="Village records" testid="commits-panel">
      {!history && <p className="muted">Reading history…</p>}
      {history && (
        <>
          <section>
            <h3>Villagers</h3>
            <label className="check">
              <input type="checkbox" checked={villagers} onChange={(e) => updateSettings({ villagers: e.target.checked })} /> Show villagers where they work most
            </label>
            <ul className="list authors">
              {history.authors.slice(0, 12).map((a) => (
                <li key={a.name}>
                  <i className="dot" style={{ background: authorColor(a.name) }} /> {a.name} <small>{a.commits} commits</small>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h3>Recent commits</h3>
            <p className="muted small">Click a commit to light up the paths between the files it touched.</p>
            <ul className="list commits">
              {history.recentCommits.map((c) => (
                <li key={c.sha}>
                  <button className={`link commit ${highlight?.sha === c.sha ? "on" : ""}`} onClick={() => void highlightCommit(highlight?.sha === c.sha ? null : c)}>
                    <span className="mono">{c.sha.slice(0, 7)}</span> {c.summary}
                    <small>
                      {c.author} · {relTime(c.date)} · {c.files.length} files
                    </small>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </Panel>
  );
}

export function LegendPanel() {
  const palette = useApp((s) => s.settings.palette);
  const pal = PALETTES[palette];
  return (
    <Panel title="Legend" testid="legend">
      <section>
        <h3>Biomes = main language</h3>
        <ul className="legend">
          {(Object.keys(BIOME_LABEL) as Biome[]).map((b) => (
            <li key={b}>
              <i className="swatch" style={{ background: pal.biome[b] }} /> {BIOME_LABEL[b]}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3>Buildings = file role</h3>
        <ul className="legend">
          {BUILDING_TYPES.map((t) => (
            <li key={t}>{BUILDING_LABEL[t]}</li>
          ))}
        </ul>
      </section>
      <section>
        <h3>Git status (shape + icon + color)</h3>
        <ul className="legend">
          <li>🏗 Scaffolding &amp; crane — modified</li>
          <li>🚩 Green flag on the roof — staged</li>
          <li>📐 Translucent blueprint + sparkle — untracked</li>
          <li>🪧 Dashed outline + “for sale” sign — deleted</li>
          <li>🎈 Red warning balloon — conflicted</li>
          <li>✎ n — changes inside a folder</li>
          <li>🟢 Green ring, rising — added (compare)</li>
        </ul>
      </section>
      <section>
        <h3>Weather &amp; villagers</h3>
        <ul className="legend">
          <li>☀️ Warm, sunny tint — lots of recent commits</li>
          <li>🌿 Mossy, overgrown — stale code</li>
          <li>🧑‍🌾 Villagers stand where their author works most</li>
        </ul>
      </section>
      <section>
        <h3>📌 Notes</h3>
        <ul className="legend">
          <li>📌 A note on this building or region (hover to read it)</li>
          <li>📌3 Several notes, some on smaller places inside</li>
        </ul>
      </section>
      <section>
        <h3>🚪 Interiors</h3>
        <ul className="legend">
          <li>Go inside a file (double-click it, or zoom right in) to see its rooms</li>
          {(["class", "interface", "type", "function", "method", "constant"] as const).map((k) => (
            <li key={k}>
              <i className="swatch" style={{ background: ROOM_COLORS[k] }} /> {KIND_LABELS[k]}
              {k === "class" ? " (methods are rooms inside it)" : ""}
            </li>
          ))}
          <li>✎ A room with uncommitted edits · click a room to read it</li>
        </ul>
      </section>
      <section>
        <h3>🏝🏝 Archipelago</h3>
        <ul className="legend">
          <li>Every project folder next to this one is an island. Click an island to work with it; Esc shows them all</li>
        </ul>
      </section>
      <section>
        <h3>🛤 Trade routes = imports</h3>
        <ul className="legend">
          <li>
            <i className="swatch" style={{ background: ROUTE_COLORS.all }} /> Busiest imports between what's on screen
          </li>
          <li>
            <i className="swatch" style={{ background: ROUTE_COLORS.mutual }} /> Two places that import each other (one arrow each way)
          </li>
          <li>➤ Arrows point from a file to what it imports; thicker = more imports. Hover a route to see them</li>
          <li>
            <i className="swatch" style={{ background: ROUTE_COLORS.out }} /> What the selection uses
          </li>
          <li>
            <i className="swatch" style={{ background: ROUTE_COLORS.in }} /> What uses the selection
          </li>
        </ul>
      </section>
      <section>
        <h3>Keys</h3>
        <ul className="legend keys">
          <li>
            <kbd>Drag</kbd> pan · <kbd>Wheel</kbd> zoom · <kbd>Right-drag</kbd> rotate
          </li>
          <li>
            <kbd>WASD</kbd>/<kbd>Arrows</kbd> pan · <kbd>+</kbd>/<kbd>-</kbd> zoom · <kbd>Q</kbd>/<kbd>E</kbd> rotate
          </li>
          <li>
            <kbd>Double-click</kbd>/<kbd>Enter</kbd> fly in (or go inside a file) · <kbd>Esc</kbd>/<kbd>Backspace</kbd> fly out
          </li>
          <li>
            <kbd>N</kbd>/<kbd>P</kbd> next/previous place · <kbd>Ctrl K</kbd> fast travel
          </li>
        </ul>
      </section>
    </Panel>
  );
}

/** What the renderer is doing right now (resolution, frame rate). */
function GraphicsNote() {
  const text = useFrameValue(() => {
    const scale = Math.round((quality.dpr / Math.max(1, window.devicePixelRatio)) * 100);
    return quality.idle ? `Drawing at ${scale}% resolution · resting while nothing moves` : `Drawing at ${scale}% resolution${quality.fps ? ` · ${quality.fps} fps` : ""}`;
  });
  return <p className="muted small graphics-note">{text}</p>;
}

/** Pull requests on the map, and how Gitlands signs in to GitHub. */
function GitHubSettings() {
  const on = useApp((x) => x.settings.pulls);
  const update = useApp((x) => x.updateSettings);
  const github = useApp((x) => x.github);
  const setToken = useApp((x) => x.setGithubToken);
  const signIn = useApp((x) => x.githubSignIn);
  const [token, setDraft] = useState("");
  const saved = github.source === "settings" && !!github.token;
  return (
    <section>
      <h3>🔀 GitHub</h3>
      <label className="row">
        <span>Show open pull requests</span>
        <input type="checkbox" checked={on} onChange={(e) => update({ pulls: e.target.checked })} data-testid="pulls-toggle" />
      </label>
      {on &&
        (inEditorHost() ? (
          github.token ? (
            <p className="muted small">Signed in through your editor{github.account ? ` as ${github.account}` : ""}.</p>
          ) : (
            <button className="btn" onClick={signIn}>
              Sign in with GitHub
            </button>
          )
        ) : saved ? (
          <p className="muted small">
            Using the token you saved.{" "}
            <button className="link small" onClick={() => setToken(null)}>
              Forget it
            </button>
          </p>
        ) : (
          <form
            className="row col"
            onSubmit={(e) => {
              e.preventDefault();
              if (token.trim()) setToken(token.trim());
              setDraft("");
            }}
          >
            <span>Token (optional; otherwise the GitHub CLI's login or $GITHUB_TOKEN)</span>
            <input type="password" autoComplete="off" placeholder="github_pat_…" value={token} onChange={(e) => setDraft(e.target.value)} aria-label="GitHub token" />
          </form>
        ))}
    </section>
  );
}

export function SettingsPanel() {
  const s = useApp((x) => x.settings);
  const update = useApp((x) => x.updateSettings);
  const [excluded, setExcluded] = useState(s.excludedDirs.join(", "));
  const row = (label: string, el: React.ReactNode) => (
    <label className="row">
      <span>{label}</span>
      {el}
    </label>
  );
  return (
    <Panel title="Settings" testid="settings">
      <section>
        <h3>Look</h3>
        {row(
          "Palette",
          <select value={s.palette} onChange={(e) => update({ palette: e.target.value as typeof s.palette })}>
            <option value="cozy">Cozy pastel</option>
            <option value="colorblind">Colorblind-safe</option>
          </select>,
        )}
        {row(
          "Layout",
          <select value={s.algo} onChange={(e) => update({ algo: e.target.value as typeof s.algo })}>
            <option value="voronoi">Organic (Voronoi)</option>
            <option value="treemap">Blocks (treemap)</option>
          </select>,
        )}
        {row(
          "Graphics",
          <select value={s.graphics} onChange={(e) => update({ graphics: e.target.value as typeof s.graphics })} data-testid="graphics">
            <option value="auto">Auto (adapts to your computer)</option>
            <option value="smooth">Smooth (for slower graphics)</option>
            <option value="sharp">Sharp (full resolution)</option>
          </select>,
        )}
        <GraphicsNote />
        {row("Flat 2D mode", <input type="checkbox" checked={s.flat} onChange={(e) => update({ flat: e.target.checked })} />)}
        {row("Rolling horizon", <input type="checkbox" checked={s.curvature} onChange={(e) => update({ curvature: e.target.checked })} />)}
        {row("Traffic", <input type="checkbox" checked={s.traffic} onChange={(e) => update({ traffic: e.target.checked })} />)}
        {row("Trees & rocks", <input type="checkbox" checked={s.decorations} onChange={(e) => update({ decorations: e.target.checked })} />)}
        {row(
          "Reduced motion",
          <select value={s.reducedMotion} onChange={(e) => update({ reducedMotion: e.target.value as typeof s.reducedMotion })}>
            <option value="auto">Follow system</option>
            <option value="on">On</option>
            <option value="off">Off</option>
          </select>,
        )}
        {row("Sound (off by default)", <input type="checkbox" checked={s.sound} onChange={(e) => update({ sound: e.target.checked })} />)}
      </section>
      <section>
        <h3>Map</h3>
        {row("Show excluded dirs as fog", <input type="checkbox" checked={s.showFog} onChange={(e) => update({ showFog: e.target.checked })} />)}
        <label className="row col">
          <span>Excluded dirs</span>
          <input
            value={excluded}
            onChange={(e) => setExcluded(e.target.value)}
            onBlur={() =>
              update({
                excludedDirs: excluded
                  .split(",")
                  .map((x) => x.trim())
                  .filter(Boolean),
              })
            }
          />
          <button
            className="link small"
            onClick={() => {
              setExcluded(DEFAULT_EXCLUDED.join(", "));
              update({ excludedDirs: DEFAULT_EXCLUDED });
            }}
          >
            reset
          </button>
        </label>
        {row("Activity window (days)", <input type="number" min={1} max={3650} value={s.heatDays} onChange={(e) => update({ heatDays: Math.max(1, Number(e.target.value) || 30) })} />)}
      </section>
      {/* In VS Code, files open in VS Code itself. */}
      {!inEditorHost() && (
        <section>
          <h3>Editor</h3>
          <label className="row col">
            <span>Command (placeholders {"{file}"} {"{line}"}; empty = $VISUAL / $EDITOR / VS Code)</span>
            <input placeholder="code -g {file}:{line}" value={s.editorCommand} onChange={(e) => update({ editorCommand: e.target.value })} />
          </label>
        </section>
      )}
      <GitHubSettings />
      <UpdateSettings />
      <section>
        <button className="link small" onClick={() => update({ onboarded: false })}>
          Show the welcome tips again
        </button>
      </section>
    </Panel>
  );
}
