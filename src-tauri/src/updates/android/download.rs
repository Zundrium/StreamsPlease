use std::{fs::File, io::Write, path::Path, time::Duration};

use reqwest::{Client, Response};
use tauri::ipc::Channel;
use tokio::{task::block_in_place, time::timeout};

use super::{progress::DownloadProgress, AndroidUpdate};
use crate::updates::{UpdateDownloadEvent, GITHUB_API_VERSION};

const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(60 * 60);
const STALL_TIMEOUT: Duration = Duration::from_secs(30);

async fn request_apk(client: &Client, update: &AndroidUpdate) -> Result<Response, String> {
    client
        .get(&update.url)
        .header("Accept", "application/octet-stream")
        .header("X-GitHub-Api-Version", GITHUB_API_VERSION)
        .timeout(DOWNLOAD_TIMEOUT)
        .send()
        .await
        .and_then(Response::error_for_status)
        .map_err(|error| format!("The update could not be downloaded: {error}"))
}

async fn next_chunk(response: &mut Response) -> Result<Option<impl AsRef<[u8]>>, String> {
    timeout(STALL_TIMEOUT, response.chunk())
        .await
        .map_err(|_| "The update download stopped responding.".to_string())?
        .map_err(|error| format!("The update could not be downloaded: {error}"))
}

fn saving(error: std::io::Error) -> String {
    format!("The update could not be saved: {error}")
}

pub(super) async fn download(
    client: &Client,
    update: &AndroidUpdate,
    path: &Path,
    on_event: &Channel<UpdateDownloadEvent>,
) -> Result<(), String> {
    let response = request_apk(client, update).await?;
    let file = block_in_place(|| File::create(path)).map_err(saving)?;
    let _ = on_event.send(UpdateDownloadEvent::Started {
        content_length: Some(update.size),
    });
    write_apk(response, file, update.size, on_event).await
}

async fn write_apk(
    mut response: Response,
    mut file: File,
    size: u64,
    on_event: &Channel<UpdateDownloadEvent>,
) -> Result<(), String> {
    let mut progress = DownloadProgress::default();
    while let Some(chunk) = next_chunk(&mut response).await? {
        let chunk = chunk.as_ref();
        progress.receive(chunk.len(), size)?;
        block_in_place(|| file.write_all(chunk)).map_err(saving)?;
        report(&mut progress, on_event);
    }
    progress.finish(size)
}

fn report(progress: &mut DownloadProgress, on_event: &Channel<UpdateDownloadEvent>) {
    if let Some(chunk_length) = progress.take_batch() {
        let _ = on_event.send(UpdateDownloadEvent::Progress { chunk_length });
    }
}
