use std::collections::HashSet;

use serde::Serialize;
use serde_json::Value;
use tauri::State;

use super::{valid_catalog_id, CatalogMedia, CatalogState};

const SERIES_QUERY: &str = r#"
    query CatalogSeriesLinks($ids: [Int!]!) {
        Page(page: 1, perPage: 8) {
            media(id_in: $ids, type: ANIME) {
                id
                relations {
                    edges {
                        relationType
                        node {
                            ...SeriesPart
                            relations { edges { relationType node { ...SeriesPart } } }
                        }
                    }
                }
            }
        }
    }
    fragment SeriesPart on Media {
        id
        idMal
        type
        title { romaji english native userPreferred }
        synonyms
        coverImage { large extraLarge }
        format
        status
        episodes
        season
        seasonYear
        startDate { year month day }
    }
"#;

#[derive(Serialize)]
pub struct SeriesLinks {
    id: i64,
    edges: Vec<SeriesEdge>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SeriesEdge {
    relation_type: &'static str,
    node: SeriesPart,
}

#[derive(Serialize)]
struct SeriesPart {
    #[serde(rename = "type")]
    media_type: &'static str,
    #[serde(flatten)]
    media: CatalogMedia,
}

fn validate_ids(ids: &[i64]) -> Result<(), String> {
    if ids.is_empty()
        || ids.len() > 8
        || ids.iter().any(|id| !valid_catalog_id(*id))
        || ids.iter().collect::<HashSet<_>>().len() != ids.len()
    {
        return Err("Choose between 1 and 8 unique AniList IDs for the series timeline.".into());
    }
    Ok(())
}

fn read_links(
    item: &Value,
    id: i64,
    links: &mut Vec<SeriesLinks>,
    neighbors: bool,
) -> Result<(), String> {
    if links.iter().any(|row| row.id == id) {
        return Ok(());
    }
    let edges = read_edges(item, id, links, neighbors)?;
    links.push(SeriesLinks { id, edges });
    Ok(())
}

fn read_edges(
    item: &Value,
    id: i64,
    links: &mut Vec<SeriesLinks>,
    neighbors: bool,
) -> Result<Vec<SeriesEdge>, String> {
    let mut edges = Vec::new();
    for raw in relation_edges(item)? {
        if let Some(edge) = read_edge(raw, id)? {
            read_neighbor(&raw["node"], &edge, links, neighbors)?;
            edges.push(edge);
        }
    }
    Ok(edges)
}

fn relation_edges(item: &Value) -> Result<&Vec<Value>, String> {
    item.pointer("/relations/edges")
        .and_then(Value::as_array)
        .filter(|edges| edges.len() <= 100)
        .ok_or_else(|| "AniList returned invalid series relations.".into())
}

fn read_edge(edge: &Value, id: i64) -> Result<Option<SeriesEdge>, String> {
    let Some(relation_type) = relation_type(edge) else {
        return Ok(None);
    };
    let node = &edge["node"];
    if node["type"] != "ANIME" || node["id"] == id {
        return Ok(None);
    }
    let node = series_part(node)?;
    Ok(Some(SeriesEdge {
        relation_type,
        node,
    }))
}

fn relation_type(edge: &Value) -> Option<&'static str> {
    match edge["relationType"].as_str()? {
        "PREQUEL" => Some("PREQUEL"),
        "SEQUEL" => Some("SEQUEL"),
        _ => None,
    }
}

fn series_part(node: &Value) -> Result<SeriesPart, String> {
    let mut media = CatalogMedia::from_anilist(node.clone())?;
    media.relations = None;
    Ok(SeriesPart {
        media_type: "ANIME",
        media,
    })
}

fn read_neighbor(
    node: &Value,
    edge: &SeriesEdge,
    links: &mut Vec<SeriesLinks>,
    neighbors: bool,
) -> Result<(), String> {
    if neighbors && links.len() < 40 && node["relations"].is_object() {
        read_links(node, edge.node.media.id, links, false)?;
    }
    Ok(())
}

fn series_results(response: &Value, max: usize) -> Result<&Vec<Value>, String> {
    response
        .pointer("/data/Page/media")
        .and_then(Value::as_array)
        .filter(|items| items.len() <= max)
        .ok_or_else(|| "AniList returned invalid series results.".into())
}

fn series_links(response: &Value, ids: &[i64]) -> Result<Vec<SeriesLinks>, String> {
    let items = series_results(response, ids.len())?;
    let mut seen = HashSet::new();
    let mut links = Vec::new();
    for item in items {
        let id = item["id"]
            .as_i64()
            .filter(|id| ids.contains(id) && seen.insert(*id))
            .ok_or("AniList returned an unexpected series ID.")?;
        read_links(item, id, &mut links, true)?;
    }
    Ok(links)
}

#[tauri::command]
pub async fn catalog_series_links(
    state: State<'_, CatalogState>,
    ids: Vec<i64>,
) -> Result<Vec<SeriesLinks>, String> {
    validate_ids(&ids)?;
    let response = state
        .anilist
        .request(SERIES_QUERY, serde_json::json!({ "ids": ids }))
        .await?;
    series_links(&response, &ids)
}

#[cfg(test)]
mod tests;
