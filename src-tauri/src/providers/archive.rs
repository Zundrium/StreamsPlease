use std::collections::HashSet;

use reqwest::Url;
use serde_json::{json, Map, Value};

use super::{
    config::Archive,
    extract::{extract, Row},
    http::{Page, Provider},
    validate::is_slug,
};
use crate::{
    catalog::{
        show_metadata::{merge_metadata, MetadataRequest},
        valid_https_url, CatalogState,
    },
    torrent::magnet::v1_info_hash,
};

const DAYS: [&str; 7] = [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
];
const KINDS: [&str; 2] = ["episode", "batch"];

pub(super) fn validate_timezone(timezone: &str) -> Result<(), String> {
    let valid = (1..=80).contains(&timezone.len())
        && timezone.bytes().all(|byte| {
            byte.is_ascii_alphanumeric() || matches!(byte, b'/' | b'_' | b'-' | b'+' | b'.')
        });
    valid.then_some(()).ok_or("Invalid time zone.".into())
}

fn has_title(row: &Row) -> bool {
    row.text("title").is_some_and(|title| !title.is_empty())
}

fn slug(row: &Row) -> Option<&str> {
    row.text("slug").filter(|slug| is_slug(slug, 160))
}

fn is_show(row: &Row) -> bool {
    has_title(row) && slug(row).is_some()
}

pub(super) fn read_index(page: &Page<'_>, body: &[u8]) -> Result<Value, String> {
    let mut rows = extract(page.parse, body, is_show)?;
    let mut seen = HashSet::new();
    rows.retain(|row| seen.insert(row.owned("slug")));
    rows.sort_by_cached_key(|row| row.owned("title").to_ascii_lowercase());
    if rows.is_empty() {
        return Err("did not return its show index".into());
    }
    let show = |row: &Row| json!({ "title": row.text("title"), "page": row.text("slug") });
    Ok(rows.iter().map(show).collect())
}

fn image_url(base: &Url, row: &Row) -> String {
    row.text("imageUrl")
        .filter(|path| !path.is_empty())
        .and_then(|path| base.join(path).ok())
        .map(String::from)
        .filter(|url| valid_https_url(url))
        .unwrap_or_default()
}

fn is_scheduled(row: &Row) -> bool {
    has_title(row) && row.text("day").is_some_and(|day| DAYS.contains(&day))
}

fn scheduled_show(base: &Url, row: &Row) -> Value {
    json!({
        "title": row.text("title"),
        "page": slug(row).unwrap_or_default(),
        "image_url": image_url(base, row),
        "time": row.owned("time"),
    })
}

pub(super) fn read_schedule(page: &Page<'_>, body: &[u8]) -> Result<Value, String> {
    let rows = extract(page.parse, body, is_scheduled)?;
    let shows = |day| {
        let today = rows.iter().filter(|row| row.text("day") == Some(day));
        today.map(|row| scheduled_show(page.url, row)).collect()
    };
    let week = DAYS.map(|day| (day.to_owned(), shows(day)));
    Ok(Value::Object(week.into_iter().collect()))
}

fn is_any(_: &Row) -> bool {
    true
}

pub(super) fn read_show(page: &Page<'_>, body: &[u8]) -> Result<Value, String> {
    let rows = extract(page.parse, body, is_any)?;
    let row = rows.first().ok_or("did not return show details")?;
    Ok(json!({
        "showId": row.owned("showId"),
        "title": row.owned("title"),
        "synopsis": row.owned("synopsis"),
        "imageUrl": image_url(page.url, row),
    }))
}

fn is_download(row: &Row) -> bool {
    let link = row.text("torrent");
    row.text("quality").is_some()
        && link.is_some_and(|link| link.is_empty() || valid_https_url(link))
        && row
            .text("magnet")
            .is_some_and(|magnet| v1_info_hash(magnet).is_ok())
}

fn is_release(row: &Row) -> bool {
    let fields = ["episode", "show", "time", "releaseDate"];
    fields.into_iter().all(|name| row.text(name).is_some())
        && row.text("kind").is_some_and(|kind| KINDS.contains(&kind))
        && row.rows("downloads").iter().any(is_download)
}

fn download(row: &Row) -> Value {
    json!({
        "res": row.text("quality"),
        "torrent": row.text("torrent"),
        "magnet": row.text("magnet"),
    })
}

fn release(row: &Row) -> Value {
    let downloads = row.rows("downloads").iter().filter(|row| is_download(row));
    json!({
        "time": row.text("time"),
        "release_date": row.text("releaseDate"),
        "show": row.text("show"),
        "episode": row.text("episode"),
        "downloads": downloads.map(download).collect::<Value>(),
    })
}

fn release_name(row: &Row) -> String {
    let fallback = || format!("{} - {}", row.owned("show"), row.owned("episode"));
    row.text("name").map_or_else(fallback, str::to_owned)
}

pub(super) fn read_releases(page: &Page<'_>, body: &[u8]) -> Result<Value, String> {
    let rows = extract(page.parse, body, is_release)?;
    let group = |kind| {
        let rows = rows.iter().filter(|row| row.text("kind") == Some(kind));
        rows.map(|row| (release_name(row), release(row)))
            .collect::<Map<_, _>>()
    };
    Ok(json!({ "episode": group("episode"), "batch": group("batch") }))
}

pub(super) fn add_details(show: &mut Map<String, Value>, page: &str, slug: &str, details: &Value) {
    let text = |name: &str| details[name].as_str().unwrap_or_default();
    let title = match text("title") {
        "" => slug.replace('-', " "),
        title => title.to_owned(),
    };
    show.insert("archive_title".into(), title.clone().into());
    show.insert("title".into(), title.into());
    show.insert("synopsis".into(), text("synopsis").into());
    show.insert("image_url".into(), text("imageUrl").into());
    show.insert("slug".into(), page.into());
}

pub(super) struct ShowQuery<'a> {
    pub page: &'a str,
    pub timezone: &'a str,
    pub metadata: MetadataRequest,
}

impl<'a> ShowQuery<'a> {
    pub(super) fn new(page: &'a str, timezone: &'a str, metadata: MetadataRequest) -> Self {
        Self {
            page,
            timezone,
            metadata,
        }
    }
}

pub(super) struct ShowRequest<'a> {
    pub slug: &'a str,
    pub query: ShowQuery<'a>,
}

impl Provider {
    fn archive(&self) -> Result<&Archive, String> {
        let archive = self.config.archive.as_ref();
        archive.ok_or_else(|| format!("{} has no show archive.", self.config.label))
    }

    pub(super) async fn index(&self) -> Result<Value, String> {
        let index = &self.archive()?.index;
        self.run(("index", index), &[], read_index).await
    }

    pub(super) async fn schedule(&self, timezone: &str) -> Result<Value, String> {
        validate_timezone(timezone)?;
        let schedule = self.archive()?.schedule.as_ref();
        let schedule = schedule.ok_or_else(|| format!("{} has no schedule.", self.config.label))?;
        let values = [("timezone", timezone)];
        self.run(("schedule", schedule), &values, read_schedule)
            .await
    }

    pub(super) async fn show(
        &self,
        catalog: Option<&CatalogState>,
        request: &ShowRequest<'_>,
    ) -> Result<Value, String> {
        let show = &self.archive()?.show;
        let values = [("slug", request.slug)];
        let details = self.run(("show", show), &values, read_show).await?;
        let releases = self.releases(request, &details);
        let metadata = find_metadata(catalog, request, &details);
        let (releases, metadata) = tokio::join!(releases, metadata);
        Ok(complete_show(releases?, request, &details, metadata))
    }

    async fn releases(&self, request: &ShowRequest<'_>, details: &Value) -> Result<Value, String> {
        let values = [
            ("slug", request.slug),
            ("showId", details["showId"].as_str().unwrap_or_default()),
            ("timezone", request.query.timezone),
        ];
        let releases = &self.archive()?.releases;
        self.run(("releases", releases), &values, read_releases)
            .await
    }
}

async fn find_metadata(
    catalog: Option<&CatalogState>,
    request: &ShowRequest<'_>,
    details: &Value,
) -> Option<Value> {
    let mut named = Map::new();
    add_details(&mut named, request.query.page, request.slug, details);
    let title = named["title"].as_str()?;
    catalog?.show_metadata(request.query.metadata, title).await
}

pub(super) fn complete_show(
    mut show: Value,
    request: &ShowRequest<'_>,
    details: &Value,
    metadata: Option<Value>,
) -> Value {
    if let Some(show) = show.as_object_mut() {
        add_details(show, request.query.page, request.slug, details);
        if let Some(metadata) = metadata {
            merge_metadata(show, &metadata);
        }
    }
    show
}
