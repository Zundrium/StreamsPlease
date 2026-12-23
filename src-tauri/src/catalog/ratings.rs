#[cfg(any(desktop, test))]
use std::path::PathBuf;
use std::{collections::HashSet, fmt::Write};

use serde::{Deserialize, Serialize};
use tauri::{Manager, State};
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;

use super::{identity::ProviderId, valid_catalog_id, CatalogState};
#[cfg(desktop)]
use crate::library_file::write_export;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RatingMapping {
    anilist_id: i64,
    mal_id: i64,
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
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("The catalog cache directory is unavailable: {error}"))?
        .join("catalog");
    match source {
        Source::Myanimelist => {
            let ids = ids.into_iter().map(ProviderId::mal).collect();
            let resolved = state.identity.resolve_ids(&ids, &cache_dir).await?;
            Ok(resolved
                .anilist_by_provider_id
                .into_iter()
                .map(|(key, anilist_id)| RatingMapping {
                    anilist_id,
                    mal_id: key.id,
                })
                .collect())
        }
        Source::Anilist => {
            let ids = ids.into_iter().collect();
            let resolved = state
                .identity
                .resolve_anilist_ids(&ids, "mal", &cache_dir)
                .await?;
            Ok(resolved
                .provider_id_by_anilist_id
                .into_iter()
                .map(|(anilist_id, mal_id)| RatingMapping { anilist_id, mal_id })
                .collect())
        }
    }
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
    let mut output = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<myanimelist>\n<myinfo><user_export_type>1</user_export_type><user_total_anime>{}</user_total_anime></myinfo>\n",
        ratings.len()
    );
    for row in ratings {
        if !valid_catalog_id(row.mal_id)
            || !ids.insert(row.mal_id)
            || !(1..=10).contains(&row.score)
            || row.title.trim().is_empty()
            || row.title.chars().count() > 512
            || row
                .title
                .chars()
                .any(|c| c.is_control() || matches!(c, '\u{fffe}' | '\u{ffff}'))
            || row.episodes > 99_999
            || row.watched > 99_999
            || !matches!(
                row.list_status.as_str(),
                "Watching" | "Completed" | "On-Hold" | "Dropped" | "Plan to Watch"
            )
        {
            return Err("The export contains a duplicate or invalid anime rating.".into());
        }
        writeln!(
            output,
            concat!(
                "<anime><series_animedb_id>{}</series_animedb_id><series_title>{}</series_title>",
                "<series_episodes>{}</series_episodes><my_watched_episodes>{}</my_watched_episodes>",
                "<my_status>{}</my_status><my_score>{}</my_score>",
                "<my_start_date>0000-00-00</my_start_date><my_finish_date>0000-00-00</my_finish_date>",
                "<update_on_import>0</update_on_import></anime>"
            ),
            row.mal_id, quick_xml::escape::escape(&row.title), row.episodes, row.watched, row.list_status, row.score
        ).map_err(|_| "Could not prepare the ratings export.")?;
    }
    output.push_str("</myanimelist>\n");
    Ok(output)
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
    tauri::async_runtime::spawn_blocking(move || {
        let contents = ratings_xml(&ratings)?;
        #[cfg(target_os = "android")]
        {
            tauri_plugin_streamsplease_mobile::call(
                &app,
                "exportDocument",
                serde_json::json!({"contents": contents, "ratings": true}),
            )
        }
        #[cfg(desktop)]
        {
            let Some(file) = app
                .dialog()
                .file()
                .set_title("Export MyAnimeList ratings")
                .set_file_name("streamsplease-ratings.xml")
                .add_filter("XML", &["xml"])
                .blocking_save_file()
            else {
                return Ok(false);
            };
            let path = file
                .into_path()
                .map_err(|error| format!("Invalid export location: {error}"))?;
            write_export(&xml_path(path)?, &contents)?;
            Ok(true)
        }
    })
    .await
    .map_err(|error| format!("Could not export ratings: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rating() -> MalRating {
        MalRating {
            mal_id: 52991,
            title: "Test & <demo> ☆".into(),
            score: 9,
            episodes: 28,
            watched: 28,
            list_status: "Completed".into(),
        }
    }

    #[test]
    fn mapping_ids_are_bounded_and_validated_before_lookups() {
        assert!(validate_ids(&[1, 2]).is_ok());
        for invalid in [vec![], vec![0], vec![-1], vec![i64::MAX], vec![1; 201]] {
            assert!(validate_ids(&invalid).is_err());
        }
    }

    #[test]
    fn xml_contains_only_escaped_series_details_progress_and_scores() {
        let data = ratings_xml(&[rating()]).unwrap();
        assert!(data.contains("<series_title>Test &amp; &lt;demo&gt; ☆</series_title>"));
        assert!(data.contains("<series_animedb_id>52991</series_animedb_id>"));
        assert!(data.contains("<my_score>9</my_score>"));
        assert!(data.contains("<my_status>Completed</my_status>"));
        assert!(data.contains("<my_watched_episodes>28</my_watched_episodes>"));
        assert!(data.contains("<update_on_import>0</update_on_import>"));
        assert!(data.ends_with("</myanimelist>\n"));
    }

    #[test]
    fn invalid_or_duplicate_ratings_and_wrong_extensions_are_rejected() {
        assert!(ratings_xml(&[]).is_err());
        assert!(ratings_xml(&[rating(), rating()]).is_err());
        for row in [
            MalRating {
                score: 11,
                ..rating()
            },
            MalRating {
                score: 0,
                ..rating()
            },
            MalRating {
                mal_id: 0,
                ..rating()
            },
            MalRating {
                title: "bad\0title".into(),
                ..rating()
            },
            MalRating {
                list_status: "<bad>".into(),
                ..rating()
            },
            MalRating {
                watched: 100_000,
                ..rating()
            },
        ] {
            assert!(ratings_xml(&[row]).is_err());
        }
        assert!(xml_path("ratings.exe".into()).is_err());
        assert!(xml_path("ratings.XML".into()).is_ok());
        assert_eq!(
            xml_path("ratings".into()).unwrap(),
            PathBuf::from("ratings.xml")
        );
    }
}
