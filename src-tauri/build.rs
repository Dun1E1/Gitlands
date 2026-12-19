fn main() {
    // tauri::generate_context! needs `frontendDist` (../dist) to exist at compile time. On a
    // fresh clone nothing has run `pnpm build` yet, so `cargo build`/`cargo test` and editors
    // (rust-analyzer) would fail. Drop in a placeholder page; `pnpm build` replaces it.
    let dist = std::path::Path::new("../dist");
    if !dist.join("index.html").exists() {
        let _ = std::fs::create_dir_all(dist);
        let _ = std::fs::write(
            dist.join("index.html"),
            "<!doctype html><title>Gitlands</title><p>Run <code>pnpm build</code> to build the UI.</p>\n",
        );
    }
    println!("cargo:rerun-if-changed=../dist/index.html");
    #[cfg(feature = "gui")]
    tauri_build::build()
}
