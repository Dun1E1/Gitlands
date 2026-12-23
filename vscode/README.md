# Gitlands for VS Code, Cursor and more

See your repository as a cozy, zoomable world map, right next to your code. Folders are lands,
sub-folders are regions and towns, and files are buildings. Live `git status` shows up on the map:
scaffolding on modified files, flags on staged ones, blueprints for new files.

![Flying from the whole repository down to a changed file](https://raw.githubusercontent.com/Dun1E1/WorldTree/main/docs/images/fly-in.gif)

## Using it

- Click the **Gitlands** folded map icon in the Activity Bar for the map in the Side Bar. It has everything the big map has.
- For more room, click **Open Map** in the Side Bar header or run **Gitlands: Open Map** from the command palette (`Ctrl+Shift+P` / `Cmd+Shift+P`).
- Open a folder with several projects in it (or a multi-root workspace) and each project is an island. Click an island to work with it.
- The map flies to the file you are editing. Turn this off with `gitlands.followActiveEditor`.
- Click a building, then **Open in editor**: the file opens beside the map. **Reveal** shows it in
  the Explorer.
- Right-click a file in the Explorer or an editor tab: **Show This File on the Map**.

![A repository as an island: each folder is a region](https://raw.githubusercontent.com/Dun1E1/WorldTree/main/docs/images/map.png)

Click a building to see the file's status, last commit, who works on it, and its functions:

![A modified file with its side panel](https://raw.githubusercontent.com/Dun1E1/WorldTree/main/docs/images/git-status.png)

Go inside a file and its classes and functions are rooms, sized by their length:

![Inside a file: functions as rooms](https://raw.githubusercontent.com/Dun1E1/WorldTree/main/docs/images/rooms.png)

Everything the desktop app does works here too: time travel through history, compare branches,
trade routes between files that import each other, notes on the map, tours, and going inside a
file to see its functions as rooms.

Gitlands needs `git` on your PATH. It works in VS Code and in editors based on it, such as Cursor, Windsurf
and VSCodium.

## How it works

The extension runs a small local server (`gitlands --serve`) for the repository and shows its map
in a panel. The server listens on 127.0.0.1 only and requires a secret token for every call, so
other web pages can't read your repository through it. In remote windows (SSH, WSL, Codespaces)
the server runs next to the repository and the editor forwards it.

## License

MIT. Gitlands is open source: https://github.com/Dun1E1/WorldTree

## Settings

| Setting | Default | |
| --- | --- | --- |
| `gitlands.followActiveEditor` | `true` | Fly the map to the file you are editing. |
| `gitlands.serverPath` | (bundled) | Use another `gitlands` binary. |

## Developing

From the Gitlands repository: `pnpm build` (the web UI), then build the binary
(`node scripts/cargo.mjs build --release --manifest-path src-tauri/Cargo.toml`), then in `vscode/`:
`pnpm install --ignore-workspace && pnpm build`, and press F5 (or
`code --extensionDevelopmentPath="$PWD" ../fixtures/demo`). While developing, the extension uses
`../src-tauri/target/{release,debug}/gitlands` and `../dist`.
