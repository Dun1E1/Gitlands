/**
 * GitHub pull requests: the 🔀 panel listing the open ones, and the side panel's section for the
 * PRs changing the selected file or folder. Picking a PR shows it on the map: pins on its files
 * and the camera on the folder that holds them.
 */
import { useState } from "react";
import { openExternal } from "../lib/external";
import { inEditorHost } from "../lib/host";
import { checksText, pullsTouching, reviewText } from "../lib/pulls";
import type { PullRequest } from "../lib/types";
import { useApp } from "../store";
import { relTime } from "./hooks";

function PullRow({ pr }: { pr: PullRequest }) {
  const focus = useApp((s) => s.pullFocus);
  const focusPull = useApp((s) => s.focusPull);
  const on = focus === pr.number;
  const review = reviewText(pr.review);
  const checks = checksText(pr.checks);
  const files = pr.changedFiles ?? pr.files?.length;
  return (
    <li className={`pull ${on ? "on" : ""}`} data-testid="pull">
      <button className="pull-main" onClick={() => void focusPull(pr.number)} aria-pressed={on} title={on ? "Stop showing it on the map" : "Show its files on the map"}>
        <span className="pull-title">
          <b className="mono">#{pr.number}</b> {pr.title}
        </span>
        <span className="pull-meta">
          {pr.draft && <span className="badge draft">Draft</span>}
          {review && (
            <span className="badge" title={review.text}>
              {review.icon} {review.text}
            </span>
          )}
          {checks && (
            <span className="badge" title={checks.text}>
              {checks.icon} {checks.text}
            </span>
          )}
        </span>
        <span className="pull-meta muted">
          {pr.author ?? "someone"} · {pr.head} → {pr.base}
          {pr.updatedAt && <> · {relTime(pr.updatedAt)}</>}
          {files !== undefined && files !== null && (
            <>
              {" "}
              · {files} file{files === 1 ? "" : "s"}
            </>
          )}
          {pr.additions !== null && pr.deletions !== null && (
            <>
              {" "}
              · <b className="plus">+{pr.additions}</b> <b className="minus">−{pr.deletions}</b>
            </>
          )}
        </span>
      </button>
      <button className="link small" onClick={() => void openExternal(pr.url)} title={pr.url}>
        Open on GitHub ↗
      </button>
    </li>
  );
}

/** How we're signed in, and how to sign in. */
function SignIn() {
  const github = useApp((s) => s.github);
  const data = useApp((s) => s.pulls.data);
  const signIn = useApp((s) => s.githubSignIn);
  const setPanel = useApp((s) => s.setPanel);
  const via = data?.signedIn;
  if (via) {
    const who = github.account ? ` as ${github.account}` : "";
    const how = via === "gh" ? " (GitHub CLI)" : via === "env" ? " ($GITHUB_TOKEN)" : github.source === "editor" ? " (your editor)" : "";
    return (
      <p className="pulls-signin muted">
        Signed in to GitHub{who}
        {how}.
      </p>
    );
  }
  return (
    <div className="pulls-signin">
      <p className="muted">Signed out: public repositories only, without reviews, checks or sizes.</p>
      {inEditorHost() ? (
        <button className="btn primary" onClick={signIn} data-testid="github-signin">
          Sign in with GitHub
        </button>
      ) : (
        <p className="muted small">
          Sign in with the GitHub CLI (<code>gh auth login</code>), or paste a token in{" "}
          <button className="link" onClick={() => setPanel("settings")}>
            Settings
          </button>
          .
        </p>
      )}
    </div>
  );
}

export function PullsPanel() {
  const pulls = useApp((s) => s.pulls);
  const load = useApp((s) => s.loadPulls);
  const setPanel = useApp((s) => s.setPanel);
  const [q, setQ] = useState("");
  const data = pulls.data;
  const query = q.trim().toLowerCase();
  const shown = (data?.pulls ?? []).filter(
    (p) => !query || `#${p.number} ${p.title} ${p.author ?? ""} ${p.head}`.toLowerCase().includes(query),
  );
  return (
    <aside className="panel left" aria-label="Pull requests" data-testid="pulls-panel">
      <div className="panel-head">
        <h2>🔀 Pull requests</h2>
        <button className="icon-btn" onClick={() => void load({ force: true })} disabled={pulls.loading} title="Refresh" aria-label="Refresh">
          {pulls.loading ? <span className="spinner" /> : "⟳"}
        </button>
        <button className="close" onClick={() => setPanel("none")} aria-label="Close">
          ×
        </button>
      </div>
      {data?.repo && (
        <p className="muted small">
          Open pull requests on{" "}
          <button className="link mono" onClick={() => void openExternal(data.repo!.url + "/pulls")}>
            {data.repo.owner}/{data.repo.name}
          </button>
          . Pick one to see its files on the map.
        </p>
      )}
      {pulls.error && (
        <p className="error-note" data-testid="pulls-error">
          {pulls.error}
        </p>
      )}
      {data && !data.repo && <p className="muted">This repository has no GitHub remote, so there are no pull requests to show.</p>}
      {data?.repo && <SignIn />}
      {!data && pulls.loading && (
        <p className="muted">
          <span className="spinner" /> Asking GitHub…
        </p>
      )}
      {data?.repo && data.pulls.length > 4 && <input className="notes-search" placeholder="Filter pull requests" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter pull requests" />}
      {data?.repo && !data.pulls.length && !pulls.error && <p className="muted">No open pull requests.</p>}
      <ul className="pulls">
        {shown.map((pr) => (
          <PullRow key={pr.number} pr={pr} />
        ))}
      </ul>
    </aside>
  );
}

/** The side panel's list of open PRs changing this file (or anything in this folder). */
export function PullsSection({ path, isDir }: { path: string; isDir: boolean }) {
  const pulls = useApp((s) => s.pulls.data?.pulls);
  const enabled = useApp((s) => s.settings.pulls);
  const focus = useApp((s) => s.pullFocus);
  const focusPull = useApp((s) => s.focusPull);
  if (!enabled || !pulls?.length) return null;
  const touching = pullsTouching(pulls, path, isDir);
  if (!touching.length) return null;
  return (
    <section className="pulls-section" data-testid="pulls-section">
      <h3>🔀 Open pull requests</h3>
      <ul>
        {touching.slice(0, 8).map((pr) => {
          const review = reviewText(pr.review);
          const checks = checksText(pr.checks);
          return (
            <li key={pr.number}>
              <button className={`link ${focus === pr.number ? "on" : ""}`} onClick={() => void focusPull(pr.number)} title="Show it on the map">
                <b className="mono">#{pr.number}</b> {pr.title}
              </button>{" "}
              {review && <span title={review.text}>{review.icon}</span>}
              {checks && <span title={checks.text}>{checks.icon}</span>}{" "}
              <button className="link small" onClick={() => void openExternal(pr.url)} title={pr.url} aria-label={`Open #${pr.number} on GitHub`}>
                ↗
              </button>
            </li>
          );
        })}
        {touching.length > 8 && <li className="muted">…and {touching.length - 8} more</li>}
      </ul>
    </section>
  );
}
