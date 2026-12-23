import { currentRemote, useApp } from "../store";
import { inEditorHost } from "../lib/host";
import { isPlain } from "../lib/islands";
import { dirIdOf } from "../world/colors";
import { viewState } from "../world/viewState";
import { useFrameValue } from "./hooks";

function Breadcrumb() {
  const focusKey = useFrameValue(() => viewState.focusKey);
  const worlds = useApp((s) => s.worlds);
  const flyTo = useApp((s) => s.flyTo);
  const flyHome = useApp((s) => s.flyHome);
  const main = worlds.find((w) => w.kind === "main");
  const all = useApp((s) => (s.archipelago ? s.group?.name : undefined));
  if (!main) return null;
  const chain = focusKey ? viewState.focus : [];
  return (
    <nav className="breadcrumb" aria-label="Where you are">
      {all && (
        <span className="crumb-wrap">
          <button className="crumb" onClick={() => flyHome("all")} title="All islands" data-testid="crumb-all">
            🌊 {all}
          </button>
          <span className="sep">›</span>
        </span>
      )}
      {chain.map((id, i) => {
        const node = main.snapshot.nodes[dirIdOf(id)];
        if (!node) return null;
        return (
          <span key={id} className="crumb-wrap">
            {i > 0 && <span className="sep">›</span>}
            <button className="crumb" data-testid={`crumb-${node.name}`} onClick={() => (i === 0 ? flyHome("island") : void flyTo({ world: "main", id: node.id }, { select: false }))}>
              {i === 0 ? "🏝 " : ""}
              {node.name}
            </button>
          </span>
        );
      })}
    </nav>
  );
}

export function TopBar() {
  const s = useApp();
  const main = s.worlds.find((w) => w.kind === "main");
  const islands = s.group?.folders.length ?? 0;
  const plain = !!main && !main.snapshot.atCommit && isPlain(main.snapshot);
  const remote = currentRemote(s);
  return (
    <header className="topbar">
      <div className="brand" title="Gitlands">
        <span className="logo">🗺️</span>
        <span className="brand-name">Gitlands</span>
      </div>
      {main && (
        <button
          className={`btn toggle ${s.settings.tree ? "on" : ""}`}
          aria-pressed={s.settings.tree}
          onClick={() => s.updateSettings({ tree: !s.settings.tree })}
          title="Folder tree (Ctrl/Cmd+B)"
          data-testid="toggle-tree"
        >
          🌳
        </button>
      )}
      {s.repoStack.length > 0 && (
        <button className="btn ghost" onClick={() => void s.back()} title="Back to the parent repository">
          ⟵ Back
        </button>
      )}
      {s.backend?.kind === "tauri" && (
        <button className="btn ghost" onClick={() => void s.pickAndOpen()} title="Open another repository">
          📂 Open
        </button>
      )}
      {/* In VS Code the window's folder is the repository; opening others belongs to the desktop app. */}
      {main && !inEditorHost() && (
        <button className="btn ghost" onClick={() => s.setRemoteOpen(true)} title="Open a repository from the web (GitHub, GitLab, …)" data-testid="open-remote">
          🌐 Open URL
        </button>
      )}
      {remote && !inEditorHost() && (
        <button
          className="btn remote-chip"
          onClick={() => void s.openRemote(remote.url)}
          disabled={!!s.cloning || !remote.url}
          title={`Downloaded from ${remote.url}. Click to fetch the latest version.`}
        >
          ☁ {remote.name} ⟳
        </button>
      )}
      {main && (
        <span className="branch" title={plain ? "This folder isn't a Git repository: its files are on the map, without history or status" : main.snapshot.head.sha}>
          {plain ? "📁 no Git" : `⎇ ${main.snapshot.atCommit?.slice(0, 7) ?? main.snapshot.head.branch ?? "detached"}`}
        </span>
      )}
      <Breadcrumb />
      <div className="spacer" />
      {main && (
        <div className="toolbar" role="toolbar" aria-label="Map tools">
          <button className="btn" onClick={() => s.setSearchOpen(true)} title="Fast travel (Ctrl/Cmd+K)" data-testid="open-search">
            🔍 <kbd>Ctrl K</kbd>
          </button>
          <button
            className={`btn toggle ${s.toursOpen || s.tour ? "on" : ""}`}
            aria-pressed={s.toursOpen}
            onClick={() => void s.setToursOpen(!s.toursOpen)}
            title="Tours: a guided bus ride through the main sights"
            data-testid="open-tours"
          >
            🧭
          </button>
          <button className={`btn ${s.panel === "changes" ? "on" : ""}`} onClick={() => s.setPanel("changes")} title="Changes">
            ✎ {s.statuses.size}
          </button>
          <button className={`btn ${s.panel === "commits" ? "on" : ""}`} onClick={() => s.setPanel("commits")} title="Recent commits & villagers">
            🕰
          </button>
          <button className={`btn toggle ${s.settings.heat ? "on" : ""}`} aria-pressed={s.settings.heat} onClick={() => s.updateSettings({ heat: !s.settings.heat })} title="Weather: recent activity heat">
            ☀️
          </button>
          <button className={`btn toggle ${s.settings.ownership ? "on" : ""}`} aria-pressed={s.settings.ownership} onClick={() => s.updateSettings({ ownership: !s.settings.ownership })} title="Color regions by main owner">
            🧑‍🌾
          </button>
          <button
            className={`btn toggle ${s.settings.routes ? "on" : ""}`}
            aria-pressed={s.settings.routes}
            onClick={() => s.updateSettings({ routes: !s.settings.routes })}
            title="Trade routes: arrows from each file to what it imports"
            data-testid="toggle-routes"
          >
            🛤
          </button>
          <button className={`btn toggle ${s.settings.flat ? "on" : ""}`} aria-pressed={s.settings.flat} onClick={() => s.updateSettings({ flat: !s.settings.flat })} title="Flat 2D mode">
            2D
          </button>
          {islands > 1 && (
            <button className={`btn toggle ${s.archipelago ? "on" : ""}`} aria-pressed={s.archipelago} onClick={() => void s.setArchipelago(!s.archipelago)} title={`Archipelago: the ${islands} projects in “${s.group!.name}” side by side, one island each`} data-testid="toggle-archipelago">
              🏝🏝
            </button>
          )}
          <button className={`btn ${s.panel === "notes" ? "on" : ""}`} onClick={() => s.setPanel("notes")} title="Notes pinned to the map" data-testid="open-notes">
            📌{s.notes.length > 0 ? ` ${s.notes.length}` : ""}
          </button>
          {s.settings.pulls && (
            <button
              className={`btn ${s.panel === "pulls" ? "on" : ""}`}
              onClick={() => s.setPanel("pulls")}
              title="GitHub pull requests"
              data-testid="open-pulls"
            >
              🔀{s.pulls.data?.pulls.length ? ` ${s.pulls.data.pulls.length}` : ""}
            </button>
          )}
          <button className={`btn ${s.panel === "legend" ? "on" : ""}`} onClick={() => s.setPanel("legend")} title="Legend">
            ?
          </button>
          <button className={`btn ${s.panel === "settings" ? "on" : ""}`} onClick={() => s.setPanel("settings")} title="Settings">
            ⚙
          </button>
        </div>
      )}
    </header>
  );
}
