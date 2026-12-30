use std::{sync::Mutex, time::Duration};

use reqwest::Client;
use serde::{Deserialize, Serialize};

use crate::http_body::read_bounded_body;

#[cfg(any(target_os = "android", test))]
pub mod android;
#[cfg(desktop)]
pub mod desktop;

#[cfg(target_os = "android")]
use android::AndroidUpdate as Update;
#[cfg(desktop)]
use tauri_plugin_updater::Update;

const GITHUB_RELEASES_URL: &str =
    "https://api.github.com/repos/Zundrium/StreamsPlease/releases?per_page=10";
const GITHUB_API_VERSION: &str = "2022-11-28";
const MAX_RELEASES_BYTES: usize = 2 * 1024 * 1024;

pub struct UpdateState {
    client: Client,
    pending: Mutex<Option<Update>>,
}

impl UpdateState {
    pub fn new() -> Result<Self, String> {
        let client = Client::builder()
            .user_agent("StreamsPlease updater")
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|error| format!("creating update client: {error}"))?;
        Ok(Self {
            client,
            pending: Mutex::new(None),
        })
    }
}

#[derive(Deserialize)]
struct GithubRelease {
    #[cfg(any(target_os = "android", test))]
    tag_name: String,
    draft: bool,
    #[cfg(any(target_os = "android", test))]
    body: Option<String>,
    assets: Vec<GithubAsset>,
}

#[derive(Deserialize)]
struct GithubAsset {
    name: String,
    url: String,
    #[cfg(any(target_os = "android", test))]
    size: u64,
    #[cfg(any(target_os = "android", test))]
    digest: Option<String>,
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum UpdateCheckResult {
    NotConfigured,
    UpToDate,
    #[serde(rename_all = "camelCase")]
    Available {
        version: String,
        current_version: String,
        notes: Option<String>,
    },
}

#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum UpdateDownloadEvent {
    #[serde(rename_all = "camelCase")]
    Started {
        content_length: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    Progress {
        chunk_length: usize,
    },
    Finished,
}

fn releases_request(client: &Client) -> reqwest::RequestBuilder {
    client
        .get(GITHUB_RELEASES_URL)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", GITHUB_API_VERSION)
}

async fn fetch_releases(client: &Client) -> Result<Vec<GithubRelease>, String> {
    let response = releases_request(client)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| format!("GitHub releases could not be checked: {error}"))?;
    read_releases(response).await
}

async fn read_releases(response: reqwest::Response) -> Result<Vec<GithubRelease>, String> {
    let bytes = read_bounded_body(response, MAX_RELEASES_BYTES, "GitHub releases").await?;
    serde_json::from_slice(&bytes)
        .map_err(|error| format!("GitHub release information could not be read: {error}"))
}

impl UpdateState {
    fn lock_pending(&self) -> Result<std::sync::MutexGuard<'_, Option<Update>>, String> {
        self.pending
            .lock()
            .map_err(|_| "The update state is unavailable.".into())
    }

    fn take_pending(&self) -> Result<Update, String> {
        self.lock_pending()?
            .take()
            .ok_or_else(|| "There is no pending update.".to_string())
    }

    fn remember(
        &self,
        update: Option<Update>,
        describe: impl FnOnce(&Update) -> UpdateCheckResult,
    ) -> Result<UpdateCheckResult, String> {
        let result = update
            .as_ref()
            .map(describe)
            .unwrap_or(UpdateCheckResult::UpToDate);
        *self.lock_pending()? = update;
        Ok(result)
    }
}

#[cfg(test)]
mod tests;
