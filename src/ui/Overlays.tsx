import { useApp } from "../store";
import { inEditorHost } from "../lib/host";
import { routeStats } from "../world/routes";
import { useFrameValue } from "./hooks";
import { CloneToast, RemoteForm } from "./OpenRemote";
import { UpdateToast } from "./Updates";

/** With trade routes on: say when they're still loading, or why none are drawn. */
function RoutesHint() {
  const on = useApp((s) => s.settings.routes && s.timeIndex === null && !s.compare && !!s.root);
  const deps = useApp((s) => s.deps);
  const selected = useApp((s) => !!s.selection);
  const drawn = useFrameValue(() => routeStats.routes);
  if (!on || drawn > 0) return null;
  let text: string;
  if (!deps) text = "Surveying trade routes…";
  else if (!deps.edges.length) text = "No trade routes: no imports between files in this repo were found.";
  else if (selected) return null; // the side panel says what the selection trades with
  else text = "No trade routes between the places on screen. Zoom in to see the imports inside them.";
  return (
    <div className="toast" data-testid="routes-hint">
      🛤 {text}
    </div>
  );
}

export function Onboarding() {
  const onboarded = useApp((s) => s.settings.onboarded);
  const hasRepo = useApp((s) => s.worlds.length > 0);
  const update = useApp((s) => s.updateSettings);
  if (onboarded || !hasRepo) return null;
  return (
    <div className="onboarding" role="dialog" aria-label="Welcome">
      <h2>Welcome to your repo's world 🌱</h2>
      <ul>
        <li>
          <b>Folders are lands</b>, sub-folders are regions and towns, <b>files are buildings</b>.
        </li>
        <li>
          <b>Scroll</b> to zoom — regions reveal what's inside as you get closer. <b>Drag</b> to pan.
        </li>
        <li>
          <b>Double-click</b> to fly in (or go inside a file), <b>Esc</b> to fly back out, <kbd>Ctrl K</kbd> to fast-travel.
        </li>
        <li>Scaffolding = modified, flags = staged, blueprints = new. Open the legend (?) anytime.</li>
      </ul>
      <button className="btn primary" onClick={() => update({ onboarded: true })} data-testid="onboarding-ok">
        Let's explore
      </button>
    </div>
  );
}

export function Welcome() {
  const backend = useApp((s) => s.backend);
  const pick = useApp((s) => s.pickAndOpen);
  const open = useApp((s) => s.openRepo);
  const loading = useApp((s) => s.loading);
  const hasRepo = useApp((s) => s.worlds.length > 0);
  if (hasRepo || loading) return null;
  return (
    <div className="welcome">
      <div className="card">
        <div className="big">🗺️</div>
        <h1>Gitlands</h1>
        <p>Your Git repository as a cozy, zoomable world map.</p>
        {inEditorHost() ? (
          <p className="muted">There's nothing to map here yet. Open a Git repository, or a folder with your projects in it, then run “Gitlands: Open Map” again.</p>
        ) : backend?.kind === "tauri" ? (
          <button className="btn primary big-btn" onClick={() => void pick()}>
            📂 Open a repository or a folder of projects
          </button>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const p = new FormData(e.currentTarget).get("path");
              if (typeof p === "string" && p.trim()) void open(p.trim());
            }}
          >
            <input name="path" placeholder="Path to a repository, or a folder of them" aria-label="Repository path" />
            <button className="btn primary">Open</button>
          </form>
        )}
        <div className="welcome-or">
          <span>or open one from the web</span>
        </div>
        <RemoteForm />
        <p className="muted small">
          Tip: run <code>gitlands path/to/repo</code> to open a repo directly.
        </p>
      </div>
    </div>
  );
}

export function Toasts() {
  const error = useApp((s) => s.error);
  const loading = useApp((s) => s.loading);
  return (
    <div className="toasts" aria-live="polite">
      <UpdateToast />
      <CloneToast />
      <RoutesHint />
      {loading && (
        <div className="toast loading">
          <span className="spinner" /> {loading}
        </div>
      )}
      {error && (
        <div className="toast error" role="alert">
          {error}
          <button className="close" onClick={() => useApp.setState({ error: null })} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}
    </div>
  );
}
