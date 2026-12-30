use std::{
    cmp::Reverse,
    collections::{HashMap, HashSet},
};

use serde_json::Value;

use super::{media_array, ANILIST_RECOMMENDATIONS_PER_SEED, ANILIST_RECOMMENDATION_LIMIT};
use crate::catalog::valid_catalog_id;

const INVALID_ITEM: &str = "AniList returned an invalid recommendation item.";

pub(super) struct AniListRecommendations {
    pub(super) values: Vec<Value>,
    pub(super) matched_seed_count: usize,
    omitted_count: usize,
}

impl AniListRecommendations {
    pub(super) fn warnings(&self, requested: usize) -> Vec<String> {
        let mut warnings = Vec::new();
        let matched = self.matched_seed_count;
        if matched < requested {
            warnings.push(format!(
                "AniList found {matched} of {requested} recommendation seed(s)."
            ));
        }
        if self.omitted_count > 0 {
            warnings.push(self.omission_warning());
        }
        warnings
    }

    fn omission_warning(&self) -> String {
        format!(
            "AniList recommendations were limited to {ANILIST_RECOMMENDATION_LIMIT} items; {} additional recommendation(s) were omitted.",
            self.omitted_count
        )
    }
}

struct Candidate {
    media: Value,
    seed_ids: HashSet<i64>,
    rating: i64,
}

impl Candidate {
    fn new(media: &Value) -> Self {
        Self {
            media: media.clone(),
            seed_ids: HashSet::new(),
            rating: 0,
        }
    }

    fn add(&mut self, seed_id: i64, rating: i64) {
        if self.seed_ids.insert(seed_id) {
            self.rating = self.rating.saturating_add(rating.max(0));
        }
    }

    fn rank(&self) -> (Reverse<usize>, Reverse<i64>, Reverse<i64>, i64) {
        let popularity = self.media["popularity"].as_i64().unwrap_or_default();
        let id = self.media["id"].as_i64().unwrap_or_default();
        (
            Reverse(self.seed_ids.len()),
            Reverse(self.rating),
            Reverse(popularity),
            id,
        )
    }
}

#[derive(Default)]
struct Recommendations {
    seen: HashSet<i64>,
    candidates: HashMap<i64, Candidate>,
}

impl Recommendations {
    fn read_seed(&mut self, source: &Value, requested: &[i64]) -> Result<(), String> {
        let seed_id = source
            .get("id")
            .and_then(Value::as_i64)
            .filter(|id| requested.contains(id))
            .ok_or("AniList returned an invalid recommendation seed.")?;
        if !self.seen.insert(seed_id) {
            return Err("AniList returned a duplicate recommendation seed.".into());
        }
        for node in recommendation_nodes(source)? {
            self.read_node(seed_id, node, requested)?;
        }
        Ok(())
    }

    fn read_node(&mut self, seed: i64, node: &Value, requested: &[i64]) -> Result<(), String> {
        let rating = recommendation_rating(node)?;
        let media = node.get("mediaRecommendation").ok_or(INVALID_ITEM)?;
        if media.is_null() {
            return Ok(());
        }
        let id = recommendation_id(media)?;
        if !is_adult(media)? && !requested.contains(&id) {
            self.add(id, media, seed, rating);
        }
        Ok(())
    }

    fn add(&mut self, id: i64, media: &Value, seed: i64, rating: i64) {
        self.candidates
            .entry(id)
            .or_insert_with(|| Candidate::new(media))
            .add(seed, rating);
    }

    fn finish(self) -> AniListRecommendations {
        let mut ranked: Vec<_> = self.candidates.into_values().collect();
        ranked.sort_by_key(Candidate::rank);
        let omitted_count = ranked.len().saturating_sub(ANILIST_RECOMMENDATION_LIMIT);
        ranked.truncate(ANILIST_RECOMMENDATION_LIMIT);
        AniListRecommendations {
            values: ranked
                .into_iter()
                .map(|candidate| candidate.media)
                .collect(),
            matched_seed_count: self.seen.len(),
            omitted_count,
        }
    }
}

fn recommendation_nodes(source: &Value) -> Result<&[Value], String> {
    let nodes = source
        .pointer("/recommendations/nodes")
        .and_then(Value::as_array)
        .ok_or("AniList returned invalid recommendations.")?;
    if nodes.len() > ANILIST_RECOMMENDATIONS_PER_SEED {
        return Err("AniList returned more recommendations than requested.".into());
    }
    Ok(nodes)
}

fn recommendation_rating(node: &Value) -> Result<i64, String> {
    match node.get("rating") {
        None | Some(Value::Null) => Ok(0),
        Some(value) => value
            .as_i64()
            .ok_or_else(|| "AniList returned an invalid recommendation rating.".to_string()),
    }
}

fn recommendation_id(media: &Value) -> Result<i64, String> {
    media
        .get("id")
        .and_then(Value::as_i64)
        .filter(|id| valid_catalog_id(*id))
        .ok_or_else(|| INVALID_ITEM.into())
}

fn is_adult(media: &Value) -> Result<bool, String> {
    match media.get("isAdult") {
        None | Some(Value::Null) => Ok(true),
        Some(Value::Bool(is_adult)) => Ok(*is_adult),
        Some(_) => Err(INVALID_ITEM.into()),
    }
}

pub(super) fn recommendation_shows(
    response: &Value,
    requested_ids: &[i64],
) -> Result<AniListRecommendations, String> {
    let sources = media_array(response, "/data/Page/media", "recommendation seed results")?;
    let mut recommendations = Recommendations::default();
    for source in sources {
        recommendations.read_seed(source, requested_ids)?;
    }
    Ok(recommendations.finish())
}
