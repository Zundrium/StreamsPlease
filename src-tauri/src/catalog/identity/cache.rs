use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
};

use super::{
    entries_from_pairs, pairs_from_entries, unix_timestamp, valid_identity_id, valid_provider_name,
    IdentityPair, ResolverState, StoredIdentityEntry, StoredLearned, StoredSource, CACHE_VERSION,
    LEARNED_CACHE_FILE, MAX_CLOCK_SKEW_SECONDS, MAX_LEARNED_CACHE_BYTES, MAX_LEARNED_ENTRIES,
    MAX_PROVIDER_IDS_PER_ENTRY, MAX_SOURCE_CACHE_BYTES, MAX_SOURCE_ENTRIES, SOURCE_CACHE_FILE,
};

impl ResolverState {
    pub(super) async fn load_files(&mut self, dir: &Path) -> Result<(), String> {
        let loaded = self.cache_dir.as_deref();
        if loaded.is_some_and(|loaded| loaded != dir) {
            return Err("The catalog identity cache directory changed unexpectedly.".into());
        }
        if !self.files_loaded {
            self.cache_dir = Some(dir.to_owned());
            self.load_source(dir).await;
            self.load_learned(dir).await;
            self.files_loaded = true;
            self.index = None;
        }
        Ok(())
    }

    async fn load_source(&mut self, dir: &Path) {
        let path = dir.join(SOURCE_CACHE_FILE);
        match read_cache_file(path, MAX_SOURCE_CACHE_BYTES).await {
            Ok(Some(bytes)) => match parse_stored_source(&bytes) {
                Ok(source) => self.source = Some(source),
                Err(error) => self.load_warnings.push(format!(
                    "The saved identity database was invalid and was ignored: {error}"
                )),
            },
            Ok(None) => {}
            Err(error) => self.load_warnings.push(format!(
                "The saved identity database could not be read: {error}"
            )),
        }
    }

    async fn load_learned(&mut self, dir: &Path) {
        let path = dir.join(LEARNED_CACHE_FILE);
        match read_cache_file(path, MAX_LEARNED_CACHE_BYTES).await {
            Ok(Some(bytes)) => match parse_stored_learned(&bytes) {
                Ok(pairs) => self.learned = pairs.into_iter().collect(),
                Err(error) => self.load_warnings.push(format!(
                    "The learned identity mappings were invalid and were ignored: {error}"
                )),
            },
            Ok(None) => {}
            Err(error) => self.load_warnings.push(format!(
                "The learned identity mappings could not be read: {error}"
            )),
        }
    }

    pub(super) async fn save_learned(&mut self, dir: &Path) -> Result<(), String> {
        if self.learned_unsaved {
            let bytes = self.learned_bytes()?;
            write_cache_file(dir.join(LEARNED_CACHE_FILE), bytes).await?;
            self.learned_unsaved = false;
        }
        Ok(())
    }

    fn learned_bytes(&self) -> Result<Vec<u8>, String> {
        let stored = StoredLearned {
            version: CACHE_VERSION,
            entries: entries_from_pairs(self.learned.iter().cloned())?,
        };
        let bytes = serde_json::to_vec(&stored).map_err(|error| {
            format!("The learned identity cache could not be prepared: {error}")
        })?;
        if bytes.len() > MAX_LEARNED_CACHE_BYTES {
            return Err("The learned identity cache is too large.".into());
        }
        Ok(bytes)
    }
}

fn validate_entries(entries: &[StoredIdentityEntry], max_entries: usize) -> Result<(), String> {
    if entries.is_empty() || entries.len() > max_entries {
        return Err("The identity cache has an invalid entry count.".into());
    }
    if !entries.iter().all(StoredIdentityEntry::valid) {
        return Err("The identity cache contains an invalid mapping.".into());
    }
    Ok(())
}

impl StoredIdentityEntry {
    fn valid(&self) -> bool {
        valid_identity_id(self.anilist_id)
            && !self.provider_ids.is_empty()
            && self.provider_ids.len() <= MAX_PROVIDER_IDS_PER_ENTRY
            && self
                .provider_ids
                .iter()
                .all(|(provider, id)| valid_provider_name(provider) && valid_identity_id(*id))
    }
}

pub(super) fn parse_stored_source(bytes: &[u8]) -> Result<StoredSource, String> {
    let source: StoredSource = serde_json::from_slice(bytes)
        .map_err(|error| format!("invalid identity cache JSON: {error}"))?;
    if source.version != CACHE_VERSION {
        return Err("unsupported identity cache version".into());
    }
    let now = unix_timestamp();
    if source.fetched_at == 0 || source.fetched_at > now.saturating_add(MAX_CLOCK_SKEW_SECONDS) {
        return Err("invalid identity cache timestamp".into());
    }
    validate_entries(&source.entries, MAX_SOURCE_ENTRIES)?;
    Ok(source)
}

fn parse_stored_learned(bytes: &[u8]) -> Result<Vec<IdentityPair>, String> {
    let learned: StoredLearned = serde_json::from_slice(bytes)
        .map_err(|error| format!("invalid learned identity JSON: {error}"))?;
    if learned.version != CACHE_VERSION {
        return Err("unsupported learned identity cache version".into());
    }
    validate_entries(&learned.entries, MAX_LEARNED_ENTRIES)?;
    pairs_from_entries(&learned.entries)
}

async fn read_cache_file(path: PathBuf, max_bytes: usize) -> Result<Option<Vec<u8>>, String> {
    tauri::async_runtime::spawn_blocking(move || read_file(path, max_bytes))
        .await
        .map_err(|error| format!("cache read task failed: {error}"))?
}

fn read_file(path: PathBuf, max_bytes: usize) -> Result<Option<Vec<u8>>, String> {
    let metadata = match std::fs::metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    if metadata.len() > max_bytes as u64 {
        return Err("cache file exceeds its size limit".into());
    }
    let file = std::fs::File::open(path).map_err(|error| error.to_string())?;
    read_bounded_file(file, max_bytes).map(Some)
}

fn read_bounded_file(file: std::fs::File, max_bytes: usize) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    file.take(max_bytes as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() > max_bytes {
        return Err("cache file exceeds its size limit".into());
    }
    Ok(bytes)
}

pub(super) async fn write_cache_file(path: PathBuf, bytes: Vec<u8>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || write_file(path, &bytes))
        .await
        .map_err(|error| format!("cache write task failed: {error}"))?
}

fn write_file(path: PathBuf, bytes: &[u8]) -> Result<(), String> {
    let mut file = temporary_file(&path)?;
    file.write_all(bytes)
        .map_err(|error| format!("The identity cache could not be written: {error}"))?;
    file.as_file()
        .sync_all()
        .map_err(|error| format!("The identity cache could not be finalized: {error}"))?;
    file.persist(path)
        .map_err(|error| format!("The identity cache could not be saved: {}", error.error))?;
    Ok(())
}

fn temporary_file(path: &Path) -> Result<tempfile::NamedTempFile, String> {
    let directory = path.parent().ok_or("The identity cache path is invalid.")?;
    std::fs::create_dir_all(directory)
        .map_err(|error| format!("The identity cache directory could not be created: {error}"))?;
    tempfile::NamedTempFile::new_in(directory)
        .map_err(|error| format!("The identity cache temporary file could not be created: {error}"))
}
