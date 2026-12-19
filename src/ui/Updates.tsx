/** "A new version is out" toast, and the Updates section of the settings. */
import { checkForUpdate, canUpdate, installUpdate, useUpdate } from "../lib/updater";
import { useApp } from "../store";
import { relTime } from "./hooks";

export function UpdateToast() {
  const state = useUpdate((s) => s.state);
  const dismissed = useUpdate((s) => s.dismissed);
  if (state.kind === "downloading" || state.kind === "installing") {
    return (
      <div className="toast loading" data-testid="update-toast">
        <span className="spinner" />{" "}
        {state.kind === "installing" ? `Installing Gitlands ${state.version}… it will restart` : `Downloading Gitlands ${state.version}${state.percent !== null ? ` · ${state.percent}%` : "…"}`}
      </div>
    );
  }
  if (state.kind !== "available" || dismissed) return null;
  return (
    <div className="toast update" role="status" data-testid="update-toast">
      🎁 Gitlands {state.version} is out.
      <button className="btn primary small" onClick={() => void installUpdate()} data-testid="update-install">
        Update &amp; restart
      </button>
      <button className="btn small" onClick={() => useUpdate.setState({ dismissed: true })}>
        Later
      </button>
    </div>
  );
}

export function UpdateSettings() {
  const auto = useApp((s) => s.settings.checkUpdates);
  const update = useApp((s) => s.updateSettings);
  const state = useUpdate((s) => s.state);
  const current = useUpdate((s) => s.current);
  if (!canUpdate()) return null;
  const busy = state.kind === "checking" || state.kind === "downloading" || state.kind === "installing";
  return (
    <section data-testid="update-settings">
      <h3>Updates</h3>
      <label className="row">
        <span>Check for updates when Gitlands starts</span>
        <input type="checkbox" checked={auto} onChange={(e) => update({ checkUpdates: e.target.checked })} />
      </label>
      <div className="row">
        <span className="muted">
          {current ? `You have ${current}. ` : ""}
          {state.kind === "checking" && "Checking…"}
          {state.kind === "latest" && `That's the latest (checked ${relTime(new Date(state.checkedAt).toISOString())}).`}
          {state.kind === "available" && `${state.version} is out.`}
          {state.kind === "error" && state.message}
        </span>
        {state.kind === "available" ? (
          <button className="btn primary small" onClick={() => void installUpdate()}>
            Update &amp; restart
          </button>
        ) : (
          <button className="btn small" disabled={busy} onClick={() => void checkForUpdate()} data-testid="update-check">
            Check now
          </button>
        )}
      </div>
    </section>
  );
}
