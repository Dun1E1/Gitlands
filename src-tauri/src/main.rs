// Prevents an additional console window on Windows in release. CLI modes re-attach to the
// parent console below.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use gitlands_lib::{api, cli, types::HistoryOpts};

#[cfg(windows)]
fn attach_console() {
    use windows_sys::Win32::System::Console::{AttachConsole, GetStdHandle, ATTACH_PARENT_PROCESS, STD_OUTPUT_HANDLE};
    unsafe {
        // Only when stdout isn't already redirected to a file/pipe.
        if GetStdHandle(STD_OUTPUT_HANDLE).is_null() {
            AttachConsole(ATTACH_PARENT_PROCESS);
        }
    }
}
#[cfg(not(windows))]
fn attach_console() {}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let parsed = match cli::parse(&args) {
        Ok(c) => c,
        Err(e) => {
            attach_console();
            eprintln!("gitlands: {e}\n\n{}", cli::USAGE);
            std::process::exit(2);
        }
    };
    match parsed {
        cli::Cli::Help => {
            attach_console();
            print!("{}", cli::USAGE);
        }
        cli::Cli::Version => {
            attach_console();
            println!("gitlands {}", env!("CARGO_PKG_VERSION"));
        }
        cli::Cli::DumpJson { path, history } => {
            attach_console();
            let t = std::time::Instant::now();
            let result = api::open_repo(&path, None).and_then(|mut snap| {
                if history {
                    let h = api::get_history(
                        &snap.root,
                        HistoryOpts {
                            since_days: gitlands_lib::config::DEFAULT_HISTORY_DAYS,
                            max_commits: gitlands_lib::config::DEFAULT_HISTORY_MAX_COMMITS,
                        },
                    )?;
                    for (id, nh) in h.nodes {
                        if let Some(n) = snap.nodes.get_mut(&id) {
                            n.churn30d = Some(nh.churn);
                            n.last_commit = nh.last_commit;
                            n.top_authors = Some(nh.top_authors);
                        }
                    }
                }
                Ok(snap)
            });
            match result {
                Ok(snap) => {
                    println!("{}", serde_json::to_string_pretty(&snap).unwrap());
                    eprintln!("gitlands: {} nodes in {} ms", snap.nodes.len(), t.elapsed().as_millis());
                }
                Err(e) => {
                    eprintln!("gitlands: {e:#}");
                    std::process::exit(1);
                }
            }
        }
        cli::Cli::Serve { path, port, static_dir } => {
            attach_console();
            api::set_launch_path(path.map(|p| absolutize(&p)));
            if let Err(e) = gitlands_lib::server::serve(port, static_dir) {
                eprintln!("gitlands: {e:#}");
                std::process::exit(1);
            }
        }
        cli::Cli::Gui { path } => {
            // Default: $GITLANDS_REPO (set by `pnpm tauri dev <path>`), else the current
            // directory if it's inside a Git working tree.
            let path = path
                .or_else(|| std::env::var("GITLANDS_REPO").ok().filter(|p| !p.is_empty()))
                .map(|p| absolutize(&p))
                .or_else(|| {
                let cwd = std::env::current_dir().ok()?;
                api::resolve_root(&cwd.to_string_lossy()).ok()
            });
            #[cfg(feature = "gui")]
            gitlands_lib::run(path);
            #[cfg(not(feature = "gui"))]
            {
                let _ = path;
                attach_console();
                eprintln!("gitlands: this build has no window (it serves the VS Code extension); use --serve\n\n{}", cli::USAGE);
                std::process::exit(2);
            }
        }
    }
}

fn absolutize(p: &str) -> String {
    std::fs::canonicalize(p)
        .map(|c| gitlands_lib::util::to_slash(&c))
        .unwrap_or_else(|_| p.to_string())
}
