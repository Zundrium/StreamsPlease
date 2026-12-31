use librqbit::{
    api::{Api, TorrentIdOrHash},
    http_api::{HttpApi, HttpApiOptions},
};
use tauri::async_runtime::JoinHandle;
use tokio::net::TcpListener;

pub(super) struct StreamServer {
    pub port: u16,
    task: JoinHandle<()>,
}

impl StreamServer {
    pub(super) async fn start(api: Api) -> Result<Self, String> {
        let listener = bind_local().await?;
        let addr = listener.local_addr().map_err(|error| error.to_string())?;
        let task = tauri::async_runtime::spawn(serve(api, listener));
        Ok(Self {
            port: addr.port(),
            task,
        })
    }
}

impl Drop for StreamServer {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn bind_local() -> Result<TcpListener, String> {
    TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|error| error.to_string())
}

async fn serve(api: Api, listener: TcpListener) {
    let server = read_only_api(api);
    if let Err(error) = server.make_http_api_and_run(listener, None).await {
        eprintln!("local torrent stream server stopped: {error:#}");
    }
}

fn read_only_api(api: Api) -> HttpApi {
    HttpApi::new(
        api,
        Some(HttpApiOptions {
            read_only: true,
            basic_auth: None,
        }),
    )
}

pub(super) fn stream_url(
    api: &Api,
    port: u16,
    id: usize,
    file_id: usize,
) -> Result<String, String> {
    check_stream(api, id, file_id)?;
    Ok(format!(
        "http://127.0.0.1:{port}/torrents/{id}/stream/{file_id}"
    ))
}

fn check_stream(api: &Api, id: usize, file_id: usize) -> Result<(), String> {
    let stream = api
        .api_stream(TorrentIdOrHash::Id(id), file_id)
        .map_err(|error| format!("The video file cannot be streamed: {error}"))?;
    if stream.len() == 0 {
        return Err("The selected video file is empty.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests;
