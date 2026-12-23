/**
 * Gitlands in VS Code: runs `gitlands --serve` on the workspace's repository and shows the map
 * (the same web UI as the desktop app) in a panel. Files open in the real editor, and the map
 * follows the file you are editing.
 *
 *   extension ──spawn──▶ gitlands --serve <folder> --port 0 --static <web>   (GITLANDS_TOKEN)
 *   panel webview ──iframe──▶ http://127.0.0.1:<port>/?api=…&host=vscode#token=…
 *   iframe ⇄ webview ⇄ extension: postMessage ({ gitlands: msg })
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync } from "node:fs";
import { join } from "node:path";
import * as vscode from "vscode";

type FromMap =
  | { type: "ready" }
  | { type: "open"; root: string; path: string; line?: number }
  | { type: "reveal"; root: string; path: string }
  | { type: "diff"; root: string; path: string; staged: boolean; status: string }
  | { type: "openUrl"; url: string }
  | { type: "githubSignIn" };

/** Read access to private repositories too, for their pull requests. */
const GITHUB_SCOPES = ["repo"];

/** The bit of VS Code's built-in Git extension API we use: URIs for a file's HEAD and index versions. */
interface GitApi {
  toGitUri(uri: vscode.Uri, ref: string): vscode.Uri;
}

function gitApi(): GitApi | undefined {
  const ext = vscode.extensions.getExtension<{ getAPI(v: 1): GitApi }>("vscode.git");
  return ext?.isActive ? ext.exports.getAPI(1) : undefined;
}

let log: vscode.OutputChannel;
let map: MapPanel | undefined;
let sidebar: MapPanel | undefined;

export function activate(context: vscode.ExtensionContext) {
  log = vscode.window.createOutputChannel("Gitlands");
  context.subscriptions.push(
    log,
    vscode.window.registerWebviewViewProvider("gitlands.sidebar", {
      async resolveWebviewView(view, _context, cancellation) {
        view.webview.options = { enableScripts: true, localResourceRoots: [] };
        await MapPanel.show(context, view, cancellation);
      },
    }, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand("gitlands.open", () => MapPanel.show(context)),
    vscode.commands.registerCommand("gitlands.showFile", async (uri?: vscode.Uri) => {
      const file = uri?.fsPath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
      const panel = await MapPanel.show(context);
      if (file) panel?.focus(file, true);
    }),
    vscode.window.onDidChangeActiveTextEditor((e) => {
      if (!e || e.document.uri.scheme !== "file") return;
      if (vscode.workspace.getConfiguration("gitlands").get("followActiveEditor", true)) {
        map?.focus(e.document.uri.fsPath);
        sidebar?.focus(e.document.uri.fsPath);
      }
    }),
  );
}

export function deactivate() {
  map?.dispose();
  sidebar?.dispose();
}

/** The folder to map: the active file's workspace folder, else the first one. */
function pickFolder(): string | undefined {
  const active = vscode.window.activeTextEditor?.document.uri;
  const folder = (active && vscode.workspace.getWorkspaceFolder(active)) ?? vscode.workspace.workspaceFolders?.[0];
  return folder?.uri.scheme === "file" ? folder.uri.fsPath : undefined;
}

/** Every folder of the window: with several, each is an island. */
function allFolders(): string[] {
  return (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === "file").map((f) => f.uri.fsPath);
}

/** The server binary and the built web UI: configured, bundled, or (developing) the repo's own. */
function locate(context: vscode.ExtensionContext): { bin: string; web: string } | string {
  const exe = process.platform === "win32" ? "gitlands.exe" : "gitlands";
  const ext = context.extensionPath;
  const configured = vscode.workspace.getConfiguration("gitlands").get<string>("serverPath", "");
  const bins = configured ? [configured] : [join(ext, "bin", exe), join(ext, "..", "src-tauri", "target", "release", exe), join(ext, "..", "src-tauri", "target", "debug", exe)];
  const bin = bins.find((b) => existsSync(b));
  if (!bin) return `Couldn't find the gitlands binary (looked at ${bins.join(", ")}).`;
  // A .vsix doesn't always keep the executable bit of the bundled binary.
  if (process.platform !== "win32" && bin.startsWith(join(ext, "bin"))) {
    try {
      chmodSync(bin, 0o755);
    } catch {
      /* read-only install: hope it's executable already */
    }
  }
  const web = [join(ext, "web"), join(ext, "..", "dist")].find((d) => existsSync(join(d, "index.html")));
  if (!web) return "Couldn't find the Gitlands web UI (build it with `pnpm build`).";
  return { bin, web };
}

/** Starts the server; resolves with its port once it is listening. */
function startServer(bin: string, web: string, folder: string, token: string): Promise<{ proc: ChildProcess; port: number }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, ["--serve", folder, "--port", "0", "--static", web], {
      env: { ...process.env, GITLANDS_TOKEN: token },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let out = "";
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error("the Gitlands server didn't start within 30 s"));
    }, 30_000);
    proc.stdout!.on("data", (d: Buffer) => {
      out += d.toString();
      const m = /GITLANDS_PORT=(\d+)/.exec(out);
      if (m) {
        clearTimeout(timer);
        resolve({ proc, port: Number(m[1]) });
      }
    });
    proc.stderr!.on("data", (d: Buffer) => log.append(d.toString()));
    proc.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    proc.on("exit", (code) => {
      clearTimeout(timer);
      log.appendLine(`gitlands server exited (${code ?? "signal"})`);
      reject(new Error(`the Gitlands server exited (code ${code}); see the Gitlands output`));
    });
  });
}

class MapPanel {
  private ready = false;
  private pending: string | undefined;
  private disposed = false;

  private constructor(
    private readonly panel: vscode.WebviewPanel | vscode.WebviewView,
    private readonly proc: ChildProcess,
  ) {
    panel.onDidDispose(() => this.dispose());
    if ("onDidChangeVisibility" in panel) {
      panel.onDidChangeVisibility(() => {
        const file = vscode.window.activeTextEditor?.document.uri;
        if (file?.scheme === "file" && vscode.workspace.getConfiguration("gitlands").get("followActiveEditor", true)) this.focus(file.fsPath);
      });
    }
    panel.webview.onDidReceiveMessage((m: FromMap) => this.onMessage(m));
    const sessions = vscode.authentication.onDidChangeSessions((e) => {
      if (e.provider.id === "github" && this.ready) void this.sendGithub(false);
    });
    panel.onDidDispose(() => sessions.dispose());
    proc.on("exit", () => {
      if (!this.disposed) void vscode.window.showWarningMessage("The Gitlands server stopped. Run “Gitlands: Open Map” to start it again.");
    });
  }

  static async show(context: vscode.ExtensionContext, view?: vscode.WebviewView, cancellation?: vscode.CancellationToken): Promise<MapPanel | undefined> {
    if (!view && map && "reveal" in map.panel) {
      map.panel.reveal(undefined, true);
      return map;
    }
    const folder = pickFolder();
    if (!folder) {
      if (view) {
        view.webview.html = "<p>Open a Git repository, or a folder of projects, to see its map.</p>";
        return;
      }
      void vscode.window.showErrorMessage("Gitlands: open a Git repository, or a folder of projects, first.");
      return;
    }
    const found = locate(context);
    if (typeof found === "string") {
      if (view) view.webview.html = "<p>Gitlands is missing its server or web UI. Check the extension installation.</p>";
      void vscode.window.showErrorMessage(`Gitlands: ${found}`);
      return;
    }
    const token = randomBytes(24).toString("hex");
    let starting: ChildProcess | undefined;
    let closed = false;
    const listener = view?.onDidDispose(() => { closed = true; });
    try {
      const { proc, port } = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Window, title: "Gitlands: starting…" },
        () => startServer(found.bin, found.web, folder, token),
      );
      starting = proc;
      // In remote windows (SSH, WSL, Codespaces) this maps the server's port to the local machine.
      const base = (await vscode.env.asExternalUri(vscode.Uri.parse(`http://127.0.0.1:${port}`))).toString().replace(/\/$/, "");
      if (closed || cancellation?.isCancellationRequested) return;
      const panel = view ?? vscode.window.createWebviewPanel("gitlands.map", "Gitlands", { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, {
        enableScripts: true,
        retainContextWhenHidden: true,
      });
      if ("reveal" in panel) panel.iconPath = vscode.Uri.file(join(context.extensionPath, "icon.png"));
      const instance = new MapPanel(panel, proc);
      panel.webview.html = page(base, token, !!view, allFolders());
      if (view) sidebar = instance;
      else map = instance;
      starting = undefined;
      return instance;
    } catch (e) {
      if (closed || cancellation?.isCancellationRequested) return;
      if (view) view.webview.html = "<p>Could not start the map. See the Gitlands output for details.</p>";
      log.show(true);
      void vscode.window.showErrorMessage(`Gitlands: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      listener?.dispose();
      starting?.kill();
    }
  }

  private get editorColumn() {
    if (!("reveal" in this.panel)) return vscode.ViewColumn.Active;
    return this.panel.viewColumn === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
  }

  /** Fly the map to `file` (once the map is up; `force` even if following is off). */
  focus(file: string, force = false) {
    if (!force && !this.panel.visible) return;
    if (!this.ready) this.pending = file;
    else void this.panel.webview.postMessage({ type: "focus", file });
  }

  private async onMessage(m: FromMap) {
    if (m.type === "ready") {
      this.ready = true;
      const follow = vscode.workspace.getConfiguration("gitlands").get("followActiveEditor", true);
      const file = this.pending ?? (follow ? vscode.window.activeTextEditor?.document.uri.fsPath : undefined);
      this.pending = undefined;
      if (file) void this.panel.webview.postMessage({ type: "focus", file });
      await this.sendGithub(false);
    } else if (m.type === "githubSignIn") {
      await this.sendGithub(true);
    } else if (m.type === "openUrl") {
      const uri = vscode.Uri.parse(m.url);
      if (["http", "https", "mailto"].includes(uri.scheme)) await vscode.env.openExternal(uri);
    } else if (m.type === "open") {
      const uri = vscode.Uri.file(join(m.root, m.path));
      const line = m.line ? Math.max(0, m.line - 1) : 0;
      // Beside the map: in the editor group the map isn't in.
      const column = this.editorColumn;
      await vscode.window.showTextDocument(uri, { viewColumn: column, selection: new vscode.Range(line, 0, line, 0), preview: true });
    } else if (m.type === "reveal") {
      await vscode.commands.executeCommand("revealInExplorer", vscode.Uri.file(join(m.root, m.path)));
    } else if (m.type === "diff") {
      await this.showDiff(m);
    }
  }

  /**
   * Hand the map VS Code's GitHub sign-in, for pull requests: silently if already signed in, or
   * asking the user when they pressed "Sign in with GitHub".
   */
  private async sendGithub(ask: boolean) {
    let session: vscode.AuthenticationSession | undefined;
    try {
      session = await vscode.authentication.getSession("github", GITHUB_SCOPES, ask ? { createIfNone: true } : { silent: true });
    } catch (e) {
      if (ask) void vscode.window.showWarningMessage(`Gitlands: GitHub sign-in failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (this.disposed) return;
    void this.panel.webview.postMessage({ type: "github", token: session?.accessToken ?? null, account: session?.account.label ?? null });
  }

  /** A file's changes in VS Code's diff editor, like clicking it in the Source Control view. */
  private async showDiff(m: Extract<FromMap, { type: "diff" }>) {
    const file = vscode.Uri.file(join(m.root, m.path));
    const column = this.editorColumn;
    const options: vscode.TextDocumentShowOptions = { viewColumn: column, preview: true };
    const name = m.path.slice(m.path.lastIndexOf("/") + 1);
    const git = gitApi();
    if (!git) {
      // The Git extension is off: VS Code's own command still shows the change.
      await vscode.commands.executeCommand("git.openChange", file);
      return;
    }
    // New files have nothing to compare with, and conflicts are resolved in the file itself.
    if ((m.status === "untracked" && !m.staged) || m.status === "conflicted") {
      await vscode.window.showTextDocument(file, options);
      return;
    }
    // "~" is the index (staged) version, as in the Source Control view.
    const [left, right, side] = m.staged
      ? [git.toGitUri(file, "HEAD"), git.toGitUri(file, "~"), "Index"]
      : [git.toGitUri(file, "~"), file, "Working Tree"];
    if (m.status === "deleted") {
      // Gone from the other side: show what it was.
      await vscode.window.showTextDocument(left, options);
      return;
    }
    await vscode.commands.executeCommand("vscode.diff", left, right, `${name} (${side})`, options);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (map === this) map = undefined;
    if (sidebar === this) sidebar = undefined;
    this.proc.kill();
    if ("dispose" in this.panel) this.panel.dispose();
  }
}

/** The webview: a full-size iframe on the server's UI, relaying messages both ways. */
function page(base: string, token: string, sidebar: boolean, folders: string[]): string {
  const nonce = randomBytes(16).toString("base64");
  const src = `${base}/?api=${encodeURIComponent(base)}&host=vscode${sidebar ? "&view=sidebar" : ""}${folders.length > 1 ? `&folders=${encodeURIComponent(JSON.stringify(folders))}` : ""}#token=${token}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${base}/; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>html, body, iframe { margin: 0; padding: 0; width: 100%; height: 100%; border: 0; overflow: hidden; background: #fdf8ef; }</style>
</head>
<body>
<iframe id="map" src="${src}" allow="clipboard-read; clipboard-write"></iframe>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const frame = document.getElementById("map");
  const origin = new URL(${JSON.stringify(base)}).origin;
  window.addEventListener("message", (e) => {
    if (e.source === frame.contentWindow) {
      if (e.origin === origin && e.data && e.data.gitlands) vscode.postMessage(e.data.gitlands);
    } else if (e.data && e.data.type) {
      frame.contentWindow.postMessage({ gitlands: e.data }, origin);
    }
  });
</script>
</body>
</html>`;
}
