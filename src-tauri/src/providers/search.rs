use std::collections::HashSet;

use serde::Serialize;
use serde_json::Value;

use super::{
    extract::{extract, Row},
    http::{Page, Provider},
};
use crate::{
    catalog::{valid_text, validate_catalog_query},
    seeding::normalize_info_hash,
    torrent::magnet::v1_info_hash,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Release {
    title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    torrent_id: Option<String>,
    info_hash: String,
    published_at: String,
    seeders: u32,
    trusted: bool,
    remake: bool,
}

fn is_release(row: &Row) -> bool {
    let present = |name| row.text(name).is_some();
    let hash = present("infoHash") || present("magnet");
    hash && ["title", "publishedAt", "seeders"].into_iter().all(present)
}

fn info_hash(row: &Row) -> Option<String> {
    row.text("infoHash")
        .and_then(normalize_info_hash)
        .or_else(|| v1_info_hash(row.text("magnet")?).ok())
}

impl Release {
    fn read(row: &Row) -> Option<Self> {
        let valid = |text: &str, max| !text.is_empty() && valid_text(text, max);
        let title = row.text("title")?.trim();
        let published_at = row.text("publishedAt")?;
        (valid(title, 768) && valid(published_at, 64)).then_some(())?;
        Some(Self {
            title: title.into(),
            torrent_id: row.text("torrentId").map(str::to_owned),
            info_hash: info_hash(row)?,
            published_at: published_at.into(),
            seeders: row.text("seeders")?.parse().ok()?,
            trusted: row.text("trusted") == Some("true"),
            remake: row.text("remake") == Some("true"),
        })
    }
}

pub(super) fn read_releases(page: &Page<'_>, body: &[u8]) -> Result<Value, String> {
    let rows = extract(page.parse, body, is_release)?;
    let mut seen = HashSet::new();
    let releases: Vec<_> = rows
        .iter()
        .take(page.limit)
        .filter_map(Release::read)
        .filter(|release| seen.insert(release.info_hash.clone()))
        .collect();
    serde_json::to_value(releases).map_err(|error| error.to_string())
}

impl Provider {
    pub(super) async fn search(&self, query: &str) -> Result<Value, String> {
        validate_catalog_query(query)?;
        let label = &self.config.label;
        let search = self.config.search.as_ref();
        let search = search.ok_or_else(|| format!("{label} cannot search releases."))?;
        let values = [("query", query.trim())];
        let mut releases = self.run(("search", search), &values, read_releases).await?;
        self.drop_invalid_ids(&mut releases);
        self.add_magnets(&mut releases)?;
        Ok(releases)
    }

    pub(super) fn add_magnets(&self, releases: &mut Value) -> Result<(), String> {
        for release in releases.as_array_mut().into_iter().flatten() {
            let hash = release["infoHash"].as_str().unwrap_or_default();
            let magnet = self.magnet(hash, release["torrentId"].as_str())?;
            release["magnet"] = magnet.into();
        }
        Ok(())
    }

    pub(super) fn drop_invalid_ids(&self, releases: &mut Value) {
        for release in releases.as_array_mut().into_iter().flatten() {
            let id = release["torrentId"].as_str();
            if id.is_some_and(|id| !self.is_torrent_id(id)) {
                release.as_object_mut().map(|item| item.remove("torrentId"));
            }
        }
    }
}
