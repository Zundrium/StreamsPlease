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
    include_neighbors: bool,
) -> Result<(), String> {
    if links.iter().any(|row| row.id == id) {
        return Ok(());
    }
    let raw = item
        .pointer("/relations/edges")
        .and_then(Value::as_array)
        .filter(|edges| edges.len() <= 100)
        .ok_or("AniList returned invalid series relations.")?;
    let mut edges = Vec::new();
    for edge in raw {
        let relation_type = match edge["relationType"].as_str() {
            Some("PREQUEL") => "PREQUEL",
            Some("SEQUEL") => "SEQUEL",
            _ => continue,
        };
        let node = &edge["node"];
        if node["type"] != "ANIME" || node["id"] == id {
            continue;
        }
        let mut media = CatalogMedia::from_anilist(node.clone())?;
        media.relations = None;
        if include_neighbors && links.len() < 40 && node["relations"].is_object() {
            read_links(node, media.id, links, false)?;
        }
        edges.push(SeriesEdge {
            relation_type,
            node: SeriesPart {
                media_type: "ANIME",
                media,
            },
        });
    }
    links.push(SeriesLinks { id, edges });
    Ok(())
}

fn series_links(response: &Value, ids: &[i64]) -> Result<Vec<SeriesLinks>, String> {
    let items = response
        .pointer("/data/Page/media")
        .and_then(Value::as_array)
        .filter(|items| items.len() <= ids.len())
        .ok_or("AniList returned invalid series results.")?;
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
mod tests {
    use super::{series_links, validate_ids};
    use serde_json::json;

    #[test]
    fn validates_bounded_series_requests_and_response_identity() {
        assert!(validate_ids(&[1, 2]).is_ok());
        for ids in [
            vec![],
            vec![0],
            vec![1, 1],
            vec![2_147_483_648],
            (1..=9).collect(),
        ] {
            assert!(validate_ids(&ids).is_err());
        }
        let response = json!({"data":{"Page":{"media":[{"id":2,"relations":{"edges":[]}}]}}});
        assert!(series_links(&response, &[1]).is_err());
        assert!(series_links(&response, &[2]).unwrap()[0].edges.is_empty());
        assert!(series_links(&json!({}), &[1]).is_err());
    }

    #[test]
    fn returns_two_levels_of_anime_links_without_nested_relations() {
        let response = json!({"data":{"Page":{"media":[{"id":2,"relations":{"edges":[
            {"relationType":"ADAPTATION","node":{"id":4,"type":"MANGA"}},
            {"relationType":"SEQUEL","node":{"id":5,"type":"MANGA"}},
            {"relationType":"SIDE_STORY","node":{"id":6,"type":"ANIME"}},
            {"relationType":"PREQUEL","node":{"id":2,"type":"ANIME"}},
            {"relationType":"SEQUEL","node":{
                "id":3,"type":"ANIME","title":{"english":"Third"},"relations":{"edges":[
                    {"relationType":"SEQUEL","node":{"id":7,"idMal":8,"type":"ANIME","episodes":24,
                        "title":{"english":"Fourth"},"startDate":{"year":2027,"month":1}}}
                ]}
            }}
        ]}}]}}});
        let rows = series_links(&response, &[2]).unwrap();
        assert_eq!(rows.len(), 2);
        let parent = rows.iter().find(|row| row.id == 2).unwrap();
        assert_eq!(parent.edges.len(), 1);
        assert!(parent.edges[0].node.media.relations.is_none());
        let next = rows.iter().find(|row| row.id == 3).unwrap();
        let value = serde_json::to_value(next).unwrap();
        assert_eq!(value["edges"][0]["relationType"], "SEQUEL");
        assert_eq!(value["edges"][0]["node"]["type"], "ANIME");
        assert_eq!(value["edges"][0]["node"]["startDate"]["month"], 1);
        assert_eq!(value["edges"][0]["node"]["idMal"], 8);
        assert_eq!(value["edges"][0]["node"]["episodes"], 24);
    }
}
