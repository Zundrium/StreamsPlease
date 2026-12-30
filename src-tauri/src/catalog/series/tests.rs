use super::{series_links, validate_ids};
use serde_json::json;

#[test]
fn validates_bounded_series_requests() {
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
}

#[test]
fn validates_response_identity() {
    let response = json!({"data":{"Page":{"media":[{"id":2,"relations":{"edges":[]}}]}}});
    assert!(series_links(&response, &[1]).is_err());
    assert!(series_links(&response, &[2]).unwrap()[0].edges.is_empty());
    assert!(series_links(&json!({}), &[1]).is_err());
}

fn sequel_chain() -> serde_json::Value {
    let fourth = json!({
        "id": 7, "idMal": 8, "type": "ANIME", "episodes": 24,
        "title": { "english": "Fourth" }, "startDate": { "year": 2027, "month": 1 }
    });
    json!({
        "id": 3, "type": "ANIME", "title": { "english": "Third" },
        "relations": { "edges": [{ "relationType": "SEQUEL", "node": fourth }] }
    })
}

fn series_page() -> serde_json::Value {
    let edges = json!([
        { "relationType": "ADAPTATION", "node": { "id": 4, "type": "MANGA" } },
        { "relationType": "SEQUEL", "node": { "id": 5, "type": "MANGA" } },
        { "relationType": "SIDE_STORY", "node": { "id": 6, "type": "ANIME" } },
        { "relationType": "PREQUEL", "node": { "id": 2, "type": "ANIME" } },
        { "relationType": "SEQUEL", "node": sequel_chain() }
    ]);
    let series = json!({ "id": 2, "relations": { "edges": edges } });
    json!({ "data": { "Page": { "media": [series] } } })
}

#[test]
fn returns_two_levels_of_anime_links_without_nested_relations() {
    let rows = series_links(&series_page(), &[2]).unwrap();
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
