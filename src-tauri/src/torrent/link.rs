pub(crate) mod network;

use librqbit::TorrentMetaV1Borrowed;
use reqwest::Url;
use serde::Serialize;

use super::{bencode::parse_torrent, episode, magnet::v1_info_hash, MAX_ROOM_MAGNET_BYTES};
use network::is_public_tracker;

const MAX_PASTED_LINK_BYTES: usize = 32_768;
const MAX_TRACKERS: usize = 12;
const MAX_TITLE_CHARS: usize = 200;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TorrentLink {
    magnet: String,
    info_hash: String,
    title: String,
}

#[tauri::command]
pub async fn torrent_link(link: String) -> Result<TorrentLink, String> {
    let link = link.trim();
    if link.len() > MAX_PASTED_LINK_BYTES {
        return Err("The link is unexpectedly long.".into());
    }
    if link.starts_with("magnet:?") {
        return from_magnet(link);
    }
    let url = Url::parse(link)
        .map_err(|_| "Enter a magnet link or an https link to a .torrent file.".to_string())?;
    let bytes = network::download(url).await?;
    tokio::task::spawn_blocking(move || from_torrent(&bytes))
        .await
        .map_err(|_| "The torrent file could not be inspected.".to_string())?
}

fn from_torrent(bytes: &[u8]) -> Result<TorrentLink, String> {
    let torrent = parse_torrent(bytes)
        .map_err(|_| "The link did not return a valid torrent file.".to_string())?
        .meta;
    if torrent.info.private {
        return Err("Torrents from private trackers cannot be shared with a room.".into());
    }
    let files = super::files::checked_files(&torrent.info)?;
    episode::choose_file(files.iter().map(|(name, len)| (name.as_str(), *len)), None)?;
    link_metadata(&torrent)
}

fn link_metadata(torrent: &TorrentMetaV1Borrowed<'_>) -> Result<TorrentLink, String> {
    let name = torrent
        .info
        .name
        .as_ref()
        .map(|name| String::from_utf8_lossy(name.as_ref()).into_owned())
        .unwrap_or_default();
    let trackers = torrent
        .iter_announce()
        .map(|url| String::from_utf8_lossy(url.as_ref()).into_owned());
    shared_link(&torrent.info_hash.as_string(), &name, trackers)
}

fn from_magnet(magnet: &str) -> Result<TorrentLink, String> {
    let info_hash = v1_info_hash(magnet)?;
    let url = Url::parse(magnet).map_err(|_| "Enter a valid magnet link.".to_string())?;
    let value = |wanted: &'static str| {
        url.query_pairs()
            .filter(move |(key, _)| key == wanted || key.strip_suffix(".1") == Some(wanted))
            .map(|(_, value)| value.into_owned())
    };
    let name = value("dn").next().unwrap_or_default();
    shared_link(&info_hash, &name, value("tr"))
}

fn shared_link(
    info_hash: &str,
    name: &str,
    trackers: impl Iterator<Item = String>,
) -> Result<TorrentLink, String> {
    let name: String = name.trim().chars().take(MAX_TITLE_CHARS).collect();
    let mut magnet = named_magnet(info_hash, &name)?;
    let public = trackers.filter(|tracker| is_public_tracker(tracker));
    add_trackers(&mut magnet, public.take(MAX_TRACKERS));
    Ok(TorrentLink {
        magnet: magnet.into(),
        info_hash: info_hash.into(),
        title: display_title(name),
    })
}

pub(crate) fn named_magnet(info_hash: &str, name: &str) -> Result<Url, String> {
    let mut magnet = Url::parse(&format!("magnet:?xt=urn:btih:{info_hash}"))
        .map_err(|error| error.to_string())?;
    if !name.is_empty() {
        magnet.query_pairs_mut().append_pair("dn", name);
    }
    Ok(magnet)
}

pub(crate) fn add_trackers(magnet: &mut Url, trackers: impl Iterator<Item = String>) {
    for tracker in trackers {
        let mut extended = magnet.clone();
        extended.query_pairs_mut().append_pair("tr", &tracker);
        if extended.as_str().len() <= MAX_ROOM_MAGNET_BYTES {
            *magnet = extended;
        }
    }
}

fn display_title(name: String) -> String {
    match name.rsplit_once('.') {
        Some((stem, _)) if episode::is_video(&name) => stem.to_string(),
        _ => name,
    }
}

#[cfg(test)]
mod tests;
