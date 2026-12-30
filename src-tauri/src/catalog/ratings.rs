#[cfg(any(desktop, test))]
use std::path::PathBuf;
use std::{collections::HashSet, fmt::Write};

use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::State;
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;

use super::{
    catalog_cache_dir,
    identity::{IdentityResolver, ProviderId},
    valid_catalog_id, CatalogState,
};
#[cfg(desktop)]
use crate::library_file::write_export;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RatingMapping {
    anilist_id: i64,
    mal_id: i64,
}

impl RatingMapping {
    fn new(anilist_id: i64, mal_id: i64) -> Self {
        Self { anilist_id, mal_id }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Anilist,
    Myanimelist,
}

fn validate_ids(ids: &[i64]) -> Result<(), String> {
    if ids.is_empty() || ids.len() > 200 || ids.iter().any(|id| !valid_catalog_id(*id)) {
        return Err("Choose from 1 to 200 valid anime IDs.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn rating_mappings(
    app: tauri::AppHandle,
    state: State<'_, CatalogState>,
    source: Source,
    ids: Vec<i64>,
) -> Result<Vec<RatingMapping>, String> {
    validate_ids(&ids)?;
    let dir = catalog_cache_dir(&app)?;
    match source {
        Source::Myanimelist => from_myanimelist(&state.identity, ids, &dir).await,
        Source::Anilist => from_anilist(&state.identity, ids, &dir).await,
    }
}

async fn from_myanimelist(
    identity: &IdentityResolver,
    ids: Vec<i64>,
    dir: &Path,
) -> Result<Vec<RatingMapping>, String> {
    let ids = ids.into_iter().map(ProviderId::mal).collect();
    let resolved = identity.resolve_ids(&ids, dir).await?;
    Ok(resolved
        .anilist_by_provider_id
        .into_iter()
        .map(|(key, id)| RatingMapping::new(id, key.id))
        .collect())
}

async fn from_anilist(
    identity: &IdentityResolver,
    ids: Vec<i64>,
    dir: &Path,
) -> Result<Vec<RatingMapping>, String> {
    let ids = ids.into_iter().collect();
    let resolved = identity.resolve_anilist_ids(&ids, "mal", dir).await?;
    Ok(resolved
        .provider_id_by_anilist_id
        .into_iter()
        .map(|(anilist_id, mal_id)| RatingMapping::new(anilist_id, mal_id))
        .collect())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MalRating {
    mal_id: i64,
    title: String,
    score: u8,
    episodes: u32,
    watched: u32,
    list_status: String,
}

fn ratings_xml(ratings: &[MalRating]) -> Result<String, String> {
    if ratings.is_empty() || ratings.len() > 10_000 {
        return Err("Choose from 1 to 10,000 anime ratings.".into());
    }
    let mut ids = HashSet::new();
    let mut output = xml_header(ratings.len());
    for row in ratings {
        row.append(&mut ids, &mut output)?;
    }
    output.push_str("</myanimelist>\n");
    Ok(output)
}

fn xml_header(count: usize) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<myanimelist>\n<myinfo><user_export_type>1</user_export_type><user_total_anime>{count}</user_total_anime></myinfo>\n"
    )
}

impl MalRating {
    fn append(&self, ids: &mut HashSet<i64>, output: &mut String) -> Result<(), String> {
        if !ids.insert(self.mal_id) || !self.is_valid() {
            return Err("The export contains a duplicate or invalid anime rating.".into());
        }
        self.write_xml(output)
            .map_err(|_| "Could not prepare the ratings export.".to_owned())
    }

    fn is_valid(&self) -> bool {
        valid_catalog_id(self.mal_id)
            && (1..=10).contains(&self.score)
            && self.valid_title()
            && self.episodes <= 99_999
            && self.watched <= 99_999
            && matches!(
                self.list_status.as_str(),
                "Watching" | "Completed" | "On-Hold" | "Dropped" | "Plan to Watch"
            )
    }

    fn valid_title(&self) -> bool {
        !self.title.trim().is_empty()
            && self.title.chars().count() <= 512
            && !self
                .title
                .chars()
                .any(|c| c.is_control() || matches!(c, '\u{fffe}' | '\u{ffff}'))
    }

    fn write_xml(&self, output: &mut String) -> std::fmt::Result {
        let title = quick_xml::escape::escape(&self.title);
        write!(
            output,
            "<anime><series_animedb_id>{}</series_animedb_id>",
            self.mal_id
        )?;
        write!(output, "<series_title>{title}</series_title>")?;
        write!(
            output,
            "<series_episodes>{}</series_episodes>",
            self.episodes
        )?;
        self.write_progress(output)
    }

    fn write_progress(&self, output: &mut String) -> std::fmt::Result {
        write!(
            output,
            "<my_watched_episodes>{}</my_watched_episodes>",
            self.watched
        )?;
        write!(output, "<my_status>{}</my_status>", self.list_status)?;
        write!(output, "<my_score>{}</my_score>", self.score)?;
        output.push_str("<my_start_date>0000-00-00</my_start_date>");
        output.push_str("<my_finish_date>0000-00-00</my_finish_date>");
        output.push_str("<update_on_import>0</update_on_import></anime>\n");
        Ok(())
    }
}

#[cfg(any(desktop, test))]
fn xml_path(mut path: PathBuf) -> Result<PathBuf, String> {
    if path.extension().is_none() {
        path.set_extension("xml");
    }
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("xml"))
    {
        return Err("Choose an XML file for your ratings.".into());
    }
    Ok(path)
}

#[tauri::command]
pub async fn export_mal_ratings(
    app: tauri::AppHandle,
    ratings: Vec<MalRating>,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || export(&app, ratings_xml(&ratings)?))
        .await
        .map_err(|error| format!("Could not export ratings: {error}"))?
}

#[cfg(target_os = "android")]
fn export(app: &tauri::AppHandle, contents: String) -> Result<bool, String> {
    tauri_plugin_streamsplease_mobile::call(
        app,
        "exportDocument",
        serde_json::json!({"contents": contents, "ratings": true}),
    )
}

#[cfg(desktop)]
fn export(app: &tauri::AppHandle, contents: String) -> Result<bool, String> {
    let Some(path) = choose_export_path(app)? else {
        return Ok(false);
    };
    write_export(&xml_path(path)?, &contents)?;
    Ok(true)
}

#[cfg(desktop)]
fn choose_export_path(app: &tauri::AppHandle) -> Result<Option<PathBuf>, String> {
    app.dialog()
        .file()
        .set_title("Export MyAnimeList ratings")
        .set_file_name("streamsplease-ratings.xml")
        .add_filter("XML", &["xml"])
        .blocking_save_file()
        .map(|file| {
            file.into_path()
                .map_err(|error| format!("Invalid export location: {error}"))
        })
        .transpose()
}

#[cfg(test)]
mod tests;
