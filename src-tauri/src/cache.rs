//! Per-repo cache directory: line-count cache for fast rescans and the layout seed
//! cache written by the front end (previous region positions, for layout stability).

use crate::util::{fnv1a64, to_slash};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// `<cache>/gitlands/<hash of root path>/`. Overridable with `GITLANDS_CACHE_DIR` (tests).
pub fn repo_cache_dir(root: &Path) -> Option<PathBuf> {
    let base = match std::env::var_os("GITLANDS_CACHE_DIR") {
        Some(d) => PathBuf::from(d),
        None => dirs::cache_dir()?.join("gitlands"),
    };
    let key = format!("{:016x}", fnv1a64(to_slash(root).to_lowercase().as_bytes()));
    Some(base.join(key))
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct CachedFile {
    pub mtime_ns: u128,
    pub size: u64,
    pub lines: Option<u64>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct ScanCache {
    pub version: u32,
    pub files: HashMap<String, CachedFile>,
}

const SCAN_CACHE_VERSION: u32 = 1;

impl ScanCache {
    pub fn load(root: &Path) -> ScanCache {
        let Some(dir) = repo_cache_dir(root) else { return ScanCache::default() };
        std::fs::read(dir.join("scan.json"))
            .ok()
            .and_then(|b| serde_json::from_slice::<ScanCache>(&b).ok())
            .filter(|c| c.version == SCAN_CACHE_VERSION)
            .unwrap_or_default()
    }

    pub fn save(&self, root: &Path) {
        let Some(dir) = repo_cache_dir(root) else { return };
        if std::fs::create_dir_all(&dir).is_err() {
            return;
        }
        let tmp = dir.join("scan.json.tmp");
        let out = ScanCache { version: SCAN_CACHE_VERSION, files: self.files.clone() };
        if let Ok(bytes) = serde_json::to_vec(&out) {
            if std::fs::write(&tmp, bytes).is_ok() {
                let _ = std::fs::rename(&tmp, dir.join("scan.json"));
            }
        }
    }
}

/// Opaque layout-seed JSON owned by the front end.
pub fn load_layout_cache(root: &Path) -> Option<String> {
    std::fs::read_to_string(repo_cache_dir(root)?.join("layout.json")).ok()
}

pub fn save_layout_cache(root: &Path, json: &str) -> anyhow::Result<()> {
    let dir = repo_cache_dir(root).ok_or_else(|| anyhow::anyhow!("no cache dir"))?;
    std::fs::create_dir_all(&dir)?;
    let tmp = dir.join("layout.json.tmp");
    std::fs::write(&tmp, json)?;
    std::fs::rename(&tmp, dir.join("layout.json"))?;
    Ok(())
}
