use super::super::{recommendation_shows, ANILIST_RECOMMENDATIONS_PER_SEED};
use serde_json::{json, Value};

fn media(id: i64, title: &str, adult: bool) -> Value {
    json!({
        "id": id,
        "idMal": id + 1000,
        "isAdult": adult,
        "title": { "romaji": title, "userPreferred": title },
        "popularity": id
    })
}

fn suggestions(id: i64, nodes: Vec<Value>) -> Value {
    json!({ "id": id, "recommendations": { "nodes": nodes } })
}

fn page(seeds: Vec<Value>) -> Value {
    json!({ "data": { "Page": { "media": seeds } } })
}

fn popular_and_unsafe() -> Value {
    let nodes = vec![
        json!({ "rating": 5, "mediaRecommendation": media(10, "Shared", false) }),
        json!({ "rating": 100, "mediaRecommendation": media(20, "Popular", false) }),
        json!({ "rating": 500, "mediaRecommendation": media(30, "Adult", true) }),
        json!({ "rating": 500, "mediaRecommendation": media(2, "Already liked", false) }),
    ];
    suggestions(1, nodes)
}

fn shared_and_unknown() -> Value {
    let unknown = json!({
        "id": 50, "isAdult": null, "title": { "romaji": "Unknown rating" }
    });
    let nodes = vec![
        json!({ "rating": 1, "mediaRecommendation": media(10, "Shared", false) }),
        json!({ "rating": null, "mediaRecommendation": media(40, "Other", false) }),
        json!({ "rating": 500, "mediaRecommendation": unknown }),
    ];
    suggestions(2, nodes)
}

#[test]
fn aggregates_anilist_recommendations_across_liked_seeds() {
    let response = page(vec![popular_and_unsafe(), shared_and_unknown()]);
    let recommendations = recommendation_shows(&response, &[1, 2]).unwrap();
    assert_eq!(recommendations.matched_seed_count, 2);
    let ids: Vec<_> = recommendations
        .values
        .iter()
        .map(|item| item["id"].as_i64().unwrap())
        .collect();
    assert_eq!(ids, [10, 20, 40]);
    assert!(ids.iter().all(|id| ![2, 30, 50].contains(id)));
}

#[test]
fn rejects_oversized_anilist_recommendations() {
    let candidate = json!({
        "rating": 1,
        "mediaRecommendation": {
            "id": 2, "isAdult": false, "title": { "romaji": "Example" }
        }
    });
    let too_many = vec![candidate; ANILIST_RECOMMENDATIONS_PER_SEED + 1];
    let oversized = page(vec![suggestions(1, too_many)]);
    assert!(recommendation_shows(&oversized, &[1]).is_err());
}

#[test]
fn rejects_an_unrequested_seed() {
    let response = page(vec![suggestions(999, vec![])]);
    assert!(recommendation_shows(&response, &[1]).is_err());
}

fn candidate(id: i64, rating: i64) -> Value {
    json!({
        "rating": rating, "mediaRecommendation": { "id": id, "isAdult": false }
    })
}

#[test]
fn a_duplicate_vote_cannot_outweigh_an_independent_recommendation() {
    let nodes = vec![candidate(11, 1), candidate(11, 100), candidate(12, 2)];
    let response = page(vec![suggestions(1, nodes)]);
    let result = recommendation_shows(&response, &[1, 2]).unwrap();
    assert_eq!(result.values.len(), 2);
    assert_eq!(result.values[0]["id"], 12);
    assert_eq!(result.values[1]["id"], 11);
    assert_eq!(
        result.warnings(2),
        ["AniList found 1 of 2 recommendation seed(s)."]
    );
}
