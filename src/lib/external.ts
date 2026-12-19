/** Open a web page in the user's browser: from the desktop app, a plain browser, or VS Code. */
import { inEditorHost, postToHost } from "./host";

export async function openExternal(url: string) {
  if (!/^(https?:|mailto:)/i.test(url)) return;
  if (inEditorHost()) {
    // A webview's iframe can't open windows; VS Code opens it (after asking about new sites).
    postToHost({ type: "openUrl", url });
  } else if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else window.open(url, "_blank", "noopener");
}
