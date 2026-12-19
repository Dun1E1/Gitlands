/**
 * Self-update (desktop app only): ask GitHub's latest release for a newer, signed build, then
 * download it, install it and restart. Releases publish `latest.json` for this (see
 * `.github/workflows/release.yml`); the app checks it on launch unless that's switched off.
 */
import type { Update } from "@tauri-apps/plugin-updater";
import { create } from "zustand";

export type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "latest"; checkedAt: number }
  | { kind: "available"; version: string; notes: string | null }
  | { kind: "downloading"; version: string; percent: number | null }
  | { kind: "installing"; version: string }
  | { kind: "error"; message: string };

interface UpdateStore {
  state: UpdateState;
  /** "Later" on the toast: don't bring it up again this session. */
  dismissed: boolean;
  /** The running app's version (desktop only). */
  current: string | null;
}

export const useUpdate = create<UpdateStore>(() => ({ state: { kind: "idle" }, dismissed: false, current: null }));

let pending: Update | null = null;

/** Updates only exist for the installed app, not the browser / serve mode. */
export function canUpdate(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Look for a newer release. `quiet`: a failure (offline, say) isn't worth showing. */
export async function checkForUpdate(opts: { quiet?: boolean } = {}): Promise<void> {
  if (!canUpdate()) return;
  const s = useUpdate.getState().state;
  if (s.kind === "checking" || s.kind === "downloading" || s.kind === "installing") return;
  useUpdate.setState({ state: { kind: "checking" } });
  try {
    const [{ check }, { getVersion }] = await Promise.all([import("@tauri-apps/plugin-updater"), import("@tauri-apps/api/app")]);
    if (!useUpdate.getState().current) useUpdate.setState({ current: await getVersion() });
    const update = await check();
    pending = update;
    useUpdate.setState({
      state: update ? { kind: "available", version: update.version, notes: update.body?.trim() || null } : { kind: "latest", checkedAt: Date.now() },
    });
  } catch (e) {
    useUpdate.setState({ state: opts.quiet ? { kind: "idle" } : { kind: "error", message: `Couldn't check for updates: ${String(e)}` } });
  }
}

/** Download and install the update found by `checkForUpdate`, then restart into it. */
export async function installUpdate(): Promise<void> {
  const update = pending;
  if (!update) return;
  const version = update.version;
  let total = 0;
  let got = 0;
  useUpdate.setState({ state: { kind: "downloading", version, percent: null } });
  try {
    await update.downloadAndInstall((ev) => {
      if (ev.event === "Started") total = ev.data.contentLength ?? 0;
      else if (ev.event === "Progress") {
        got += ev.data.chunkLength;
        useUpdate.setState({ state: { kind: "downloading", version, percent: total ? Math.min(100, Math.round((got / total) * 100)) : null } });
      } else if (ev.event === "Finished") useUpdate.setState({ state: { kind: "installing", version } });
    });
    // Windows closes the app itself to run the installer; elsewhere, restart into the new version.
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
  } catch (e) {
    useUpdate.setState({ state: { kind: "error", message: `The update didn't install: ${String(e)}` } });
  }
}
