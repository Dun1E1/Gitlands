/** Opening repositories that aren't on this computer: by address, plus the ones downloaded before. */
import { useEffect, useRef, useState } from "react";
import { sameRepoPath, useApp } from "../store";
import { relTime } from "./hooks";

export function RemoteForm({ autoFocus = false }: { autoFocus?: boolean }) {
  const openRemote = useApp((s) => s.openRemote);
  const openRepo = useApp((s) => s.openRepo);
  const removeRemote = useApp((s) => s.removeRemote);
  const setRemoteOpen = useApp((s) => s.setRemoteOpen);
  const remotes = useApp((s) => s.remotes);
  const root = useApp((s) => s.root);
  const busy = useApp((s) => !!s.cloning);
  const [url, setUrl] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus) setTimeout(() => input.current?.focus(), 0);
  }, [autoFocus]);

  return (
    <div className="remote-form">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (url.trim()) void openRemote(url.trim());
        }}
      >
        <input
          ref={input}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://github.com/owner/repo"
          aria-label="Repository address"
          spellCheck={false}
          autoComplete="off"
          data-testid="remote-url"
        />
        <button className="btn primary" disabled={busy || !url.trim()} data-testid="remote-open">
          Open
        </button>
      </form>
      <p className="muted small remote-hint">
        Any Git address works: <code>https://…</code>, <code>git@host:owner/repo.git</code>, or just <code>owner/repo</code> for GitHub. Private
        repositories use your own git sign-in.
      </p>
      {remotes.length > 0 && (
        <>
          <h3 className="remote-recent-title">Downloaded before</h3>
          <ul className="remote-recent">
            {remotes.map((r) => {
              const current = !!root && sameRepoPath(root, r.path);
              return (
                <li key={r.path}>
                  <button
                    className="link remote-recent-open"
                    title={`Open ${r.url || r.name} (offline copy)`}
                    onClick={() => {
                      setRemoteOpen(false);
                      void openRepo(r.path);
                    }}
                  >
                    <b>{r.name}</b>
                    <span className="muted small">
                      {r.url.replace(/^https?:\/\//, "")}
                      {r.updatedAt ? ` · updated ${relTime(r.updatedAt)}` : ""}
                    </span>
                  </button>
                  <button
                    className="icon-btn"
                    title={`Download the latest ${r.name}`}
                    aria-label={`Update ${r.name}`}
                    disabled={busy || !r.url}
                    onClick={() => void openRemote(r.url)}
                  >
                    ⟳
                  </button>
                  <button
                    className="icon-btn"
                    title={current ? "Open another repository before deleting this one" : `Delete the downloaded copy of ${r.name}`}
                    aria-label={`Delete ${r.name}`}
                    disabled={busy || current}
                    onClick={() => {
                      if (window.confirm(`Delete the downloaded copy of ${r.name}? You can download it again any time.`)) void removeRemote(r.path);
                    }}
                  >
                    🗑
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

export function RemoteDialog() {
  const open = useApp((s) => s.remoteOpen);
  const setOpen = useApp((s) => s.setRemoteOpen);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={() => setOpen(false)} onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <div className="remote-dialog" role="dialog" aria-label="Open a repository from the web" onMouseDown={(e) => e.stopPropagation()}>
        <div className="panel-head">
          <h2>🌐 Open from the web</h2>
          <button className="close" onClick={() => setOpen(false)} aria-label="Close">
            ×
          </button>
        </div>
        <RemoteForm autoFocus />
      </div>
    </div>
  );
}

/** Progress for a download in progress, with a way out. */
export function CloneToast() {
  const cloning = useApp((s) => s.cloning);
  const cancel = useApp((s) => s.cancelClone);
  if (!cloning) return null;
  const { name, phase, percent } = cloning;
  return (
    <div className="toast loading clone-toast" data-testid="clone-progress">
      <span className="spinner" />
      <span className="clone-text">
        Downloading <b>{name}</b>
        <span className="muted small">
          {phase ? ` · ${phase}` : " · connecting…"}
          {percent !== null ? ` ${percent}%` : ""}
        </span>
        {percent !== null && (
          <span className="clone-bar" aria-hidden>
            <span style={{ width: `${percent}%` }} />
          </span>
        )}
      </span>
      <button className="btn ghost small" onClick={cancel}>
        Cancel
      </button>
    </div>
  );
}
