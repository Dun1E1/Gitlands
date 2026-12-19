# Gitlands for VS Code (prototype)

Shows the repository open in VS Code as the Gitlands map, in a panel beside your code.

- **Gitlands: Open Map** (command palette) opens it.
- The map follows the file you are editing (setting `gitlands.followActiveEditor`).
- "Open in editor" on the map opens the file in VS Code; "Reveal" shows it in the Explorer.
- **Gitlands: Show This File on the Map** is also in the editor tab and Explorer context menus.

## How it works

The extension starts `gitlands --serve <folder> --port 0 --static <web UI>` with a random
`GITLANDS_TOKEN`, then shows the server's page in an iframe inside a webview. The API refuses
calls without the token, so other web pages can't read the repo through the local port. In
remote windows (SSH, WSL, Codespaces) the extension runs next to the repo and VS Code forwards
the port.

## Try it from this repo

```sh
pnpm build                                   # the web UI → dist/
pnpm tauri build --no-bundle                 # or a debug build: node scripts/cargo.mjs build --manifest-path src-tauri/Cargo.toml
cd vscode && pnpm install --ignore-workspace && pnpm build
code --extensionDevelopmentPath="$PWD" ../fixtures/demo
```

Or open the `vscode/` folder in VS Code and press F5. While developing, the extension uses
`../src-tauri/target/{release,debug}/gitlands` and `../dist`; a packaged extension would carry
them in `bin/` and `web/`.
