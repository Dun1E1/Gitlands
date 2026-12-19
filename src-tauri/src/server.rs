//! `gitlands --serve <path>`: the same command surface over local HTTP, so the web UI can
//! run in a plain browser (E2E tests, portability to other hosts such as an editor webview).
//!
//!   POST /api/<command>   body: JSON args  → JSON result | {"error": "..."}
//!   GET  /api/events?since=<seq>           → long-poll {"seq": n, "events": [...]}
//!   GET  /*                                 → static files from `--static <dir>` (SPA fallback)
//!
//! Binds to 127.0.0.1 only. `--port 0` lets the OS pick a free port; the chosen one is printed
//! on stdout as `GITLANDS_PORT=<n>` for whoever started the server (the VS Code extension).
//!
//! With `$GITLANDS_TOKEN` set, every /api/ call except /api/health must carry it in the
//! `x-gitlands-token` header. Any web page can reach a port on 127.0.0.1, so a server that runs
//! for long (as the extension's does) needs this to keep other sites away from the repo.

use crate::api;
use crate::types::RepoEvent;
use serde_json::json;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;
use tiny_http::{Header, Method, Request, Response, Server};

#[derive(Default)]
struct EventLog {
    seq: u64,
    events: Vec<(u64, RepoEvent)>,
}

pub fn serve(port: u16, static_dir: Option<PathBuf>) -> anyhow::Result<()> {
    let token: Option<Arc<str>> = std::env::var("GITLANDS_TOKEN").ok().filter(|t| !t.is_empty()).map(Into::into);
    let log: Arc<(Mutex<EventLog>, Condvar)> = Arc::new((Mutex::new(EventLog::default()), Condvar::new()));
    {
        let log = log.clone();
        api::set_event_sink(Arc::new(move |ev: RepoEvent| {
            let (m, cv) = &*log;
            let mut l = m.lock().unwrap();
            l.seq += 1;
            let s = l.seq;
            l.events.push((s, ev));
            if l.events.len() > 1000 {
                l.events.drain(..500);
            }
            cv.notify_all();
        }));
    }
    let server = Server::http(("127.0.0.1", port)).map_err(|e| anyhow::anyhow!("bind 127.0.0.1:{port}: {e}"))?;
    let port = server.server_addr().to_ip().map_or(port, |a| a.port());
    eprintln!("gitlands: serving on http://127.0.0.1:{port}");
    println!("GITLANDS_PORT={port}");
    let _ = std::io::stdout().flush();
    for req in server.incoming_requests() {
        let log = log.clone();
        let static_dir = static_dir.clone();
        let token = token.clone();
        std::thread::spawn(move || handle(req, &log, static_dir.as_deref(), token.as_deref()));
    }
    Ok(())
}

fn header(k: &str, v: &str) -> Header {
    Header::from_bytes(k.as_bytes(), v.as_bytes()).unwrap()
}

fn cors<R: Read>(r: Response<R>) -> Response<R> {
    r.with_header(header("Access-Control-Allow-Origin", "*"))
        .with_header(header("Access-Control-Allow-Headers", "content-type, x-gitlands-token"))
        .with_header(header("Access-Control-Allow-Methods", "GET, POST, OPTIONS"))
}

fn json_response(status: u16, body: String) -> Response<std::io::Cursor<Vec<u8>>> {
    cors(Response::from_string(body).with_status_code(status).with_header(header("Content-Type", "application/json")))
}

/// Whether a request may use the API: always without a token, else only with the same token.
fn authorized(req: &Request, token: Option<&str>) -> bool {
    let Some(token) = token else { return true };
    req.headers()
        .iter()
        .find(|h| h.field.equiv("x-gitlands-token"))
        .is_some_and(|h| same(h.value.as_str().as_bytes(), token.as_bytes()))
}

/// Compares without stopping at the first difference (no timing hints about the token).
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

fn handle(mut req: Request, log: &Arc<(Mutex<EventLog>, Condvar)>, static_dir: Option<&std::path::Path>, token: Option<&str>) {
    let url = req.url().to_string();
    let (path, query) = url.split_once('?').unwrap_or((&url, ""));
    let path = path.to_string();

    if req.method() == &Method::Options {
        let _ = req.respond(cors(Response::empty(204)));
        return;
    }

    if path == "/api/health" {
        let _ = req.respond(json_response(200, json!({ "ok": true }).to_string()));
        return;
    }

    if path.starts_with("/api/") && !authorized(&req, token) {
        let _ = req.respond(json_response(401, json!({ "error": "missing or wrong token" }).to_string()));
        return;
    }

    if path == "/api/events" {
        let since: u64 = query
            .split('&')
            .find_map(|kv| kv.strip_prefix("since="))
            .and_then(|v| v.parse().ok())
            .unwrap_or(0);
        let (m, cv) = &**log;
        let guard = m.lock().unwrap();
        let (guard, _) = cv
            .wait_timeout_while(guard, Duration::from_secs(20), |l| l.seq <= since)
            .unwrap();
        let events: Vec<&RepoEvent> = guard.events.iter().filter(|(s, _)| *s > since).map(|(_, e)| e).collect();
        let body = json!({ "seq": guard.seq, "events": events }).to_string();
        drop(guard);
        let _ = req.respond(json_response(200, body));
        return;
    }

    if let Some(cmd) = path.strip_prefix("/api/") {
        let mut body = String::new();
        let _ = req.as_reader().read_to_string(&mut body);
        let args: serde_json::Value = if body.trim().is_empty() {
            serde_json::Value::Null
        } else {
            match serde_json::from_str(&body) {
                Ok(v) => v,
                Err(e) => {
                    let _ = req.respond(json_response(400, json!({ "error": e.to_string() }).to_string()));
                    return;
                }
            }
        };
        let resp = match api::dispatch(cmd, args) {
            Ok(v) => json_response(200, v.to_string()),
            Err(e) => json_response(500, json!({ "error": format!("{e:#}") }).to_string()),
        };
        let _ = req.respond(resp);
        return;
    }

    // Static files.
    let Some(dir) = static_dir else {
        let _ = req.respond(cors(Response::from_string("gitlands API server").with_status_code(200)));
        return;
    };
    let rel = path.trim_start_matches('/');
    let rel = if rel.is_empty() || rel.contains("..") { "index.html" } else { rel };
    let mut file = dir.join(rel);
    if !file.is_file() {
        file = dir.join("index.html");
    }
    match std::fs::read(&file) {
        Ok(bytes) => {
            let ct = match file.extension().and_then(|e| e.to_str()).unwrap_or("") {
                "html" => "text/html; charset=utf-8",
                "js" | "mjs" => "text/javascript",
                "css" => "text/css",
                "json" => "application/json",
                "svg" => "image/svg+xml",
                "png" => "image/png",
                "woff2" => "font/woff2",
                "woff" => "font/woff",
                "wasm" => "application/wasm",
                _ => "application/octet-stream",
            };
            let _ = req.respond(cors(Response::from_data(bytes).with_header(header("Content-Type", ct))));
        }
        Err(_) => {
            let _ = req.respond(cors(Response::from_string("not found").with_status_code(404)));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::same;

    #[test]
    fn tokens_compare_whole() {
        assert!(same(b"abc", b"abc"));
        assert!(!same(b"abc", b"abd"));
        assert!(!same(b"abc", b"ab"));
        assert!(!same(b"", b"x"));
    }
}
