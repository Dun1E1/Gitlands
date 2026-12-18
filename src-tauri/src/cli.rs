//! Command-line parsing for the `gitlands` binary.

use crate::config::DEFAULT_SERVE_PORT;
use std::path::PathBuf;

#[derive(Debug, PartialEq)]
pub enum Cli {
    /// Open the desktop app (optionally on a repo).
    Gui { path: Option<String> },
    /// Print the RepoSnapshot (with statuses) as JSON and exit.
    DumpJson { path: String, history: bool },
    /// Serve the API (and optionally the built UI) over local HTTP.
    Serve { path: Option<String>, port: u16, static_dir: Option<PathBuf> },
    Help,
    Version,
}

pub const USAGE: &str = "\
gitlands — your repository as a cozy, zoomable world map

USAGE:
    gitlands [path]                     Open the app on a repo (default: current directory)
    gitlands --dump-json <path>         Print the repo snapshot as JSON (debugging)
             [--history]                  …including churn/authors per node
    gitlands --serve [path] [--port N]  Serve the API over http://127.0.0.1:N (default 7420)
             [--static <dir>]             …and the built web UI from <dir>
    gitlands --help | --version
";

pub fn parse(args: &[String]) -> Result<Cli, String> {
    let mut it = args.iter().peekable();
    let mut path: Option<String> = None;
    let mut mode = "gui";
    let mut port = DEFAULT_SERVE_PORT;
    let mut static_dir = None;
    let mut history = false;
    while let Some(a) = it.next() {
        match a.as_str() {
            "-h" | "--help" => return Ok(Cli::Help),
            "-V" | "--version" => return Ok(Cli::Version),
            "--dump-json" => mode = "dump",
            "--serve" => mode = "serve",
            "--history" => history = true,
            "--port" => {
                port = it.next().and_then(|p| p.parse().ok()).ok_or("--port needs a number")?;
            }
            "--static" => static_dir = Some(PathBuf::from(it.next().ok_or("--static needs a directory")?)),
            s if s.starts_with('-') => return Err(format!("unknown flag {s}")),
            s => {
                if path.is_some() {
                    return Err(format!("unexpected argument {s}"));
                }
                path = Some(s.to_string());
            }
        }
    }
    Ok(match mode {
        "dump" => Cli::DumpJson { path: path.unwrap_or_else(|| ".".into()), history },
        "serve" => Cli::Serve { path, port, static_dir },
        _ => Cli::Gui { path },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(a: &[&str]) -> Result<Cli, String> {
        parse(&a.iter().map(|s| s.to_string()).collect::<Vec<_>>())
    }

    #[test]
    fn parses() {
        assert_eq!(p(&[]).unwrap(), Cli::Gui { path: None });
        assert_eq!(p(&["repo"]).unwrap(), Cli::Gui { path: Some("repo".into()) });
        assert_eq!(p(&["--dump-json", "x"]).unwrap(), Cli::DumpJson { path: "x".into(), history: false });
        assert_eq!(
            p(&["--serve", "x", "--port", "9000"]).unwrap(),
            Cli::Serve { path: Some("x".into()), port: 9000, static_dir: None }
        );
        assert!(p(&["--bogus"]).is_err());
    }
}
