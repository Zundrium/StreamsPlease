use std::collections::HashSet;

use serde_json::Value;

use super::media_array;

pub(super) fn normalize_anilist_title(value: &str) -> String {
    value
        .split(|ch: char| !ch.is_alphanumeric())
        .filter(|token| !token.is_empty())
        .map(|token| {
            token
                .chars()
                .flat_map(char::to_lowercase)
                .collect::<String>()
        })
        .map(expand_season)
        .collect::<Vec<_>>()
        .join(" ")
}

fn expand_season(token: String) -> String {
    if let Some(season) = token.strip_prefix('s') {
        if !season.is_empty() && season.bytes().all(|byte| byte.is_ascii_digit()) {
            return season.to_owned();
        }
    }
    token
}

pub(super) fn anilist_search_queries(title: &str) -> [String; 3] {
    let exact = title.trim().to_owned();
    let normalized = normalize_anilist_title(title);
    let short = short_query(title, &normalized);
    [exact, normalized, short]
}

fn short_query(title: &str, normalized: &str) -> String {
    if let Some(prefix) = title_prefix(title) {
        return prefix;
    }
    normalized
        .split_whitespace()
        .take(4)
        .collect::<Vec<_>>()
        .join(" ")
}

fn title_prefix(title: &str) -> Option<String> {
    let (index, _) = title
        .char_indices()
        .find(|&(index, ch)| index >= 4 && matches!(ch, '.' | ':' | '!' | '?' | '–' | '—'))?;
    let prefix = normalize_anilist_title(&title[..index]);
    (prefix.split_whitespace().count() >= 2).then_some(prefix)
}

pub(super) fn anilist_title_similarity(source: &str, candidate: &str) -> f64 {
    let source = normalize_anilist_title(source);
    let candidate = normalize_anilist_title(candidate);
    if source.is_empty() || candidate.is_empty() {
        return 0.0;
    }
    let left = source.replace(' ', "");
    let right = candidate.replace(' ', "");
    if left == right {
        return 1.0;
    }
    token_score(&source, &candidate).max(containment_score(&left, &right))
}

fn token_score(source: &str, candidate: &str) -> f64 {
    let source = source.split_whitespace().collect::<HashSet<_>>();
    let candidate = candidate.split_whitespace().collect::<HashSet<_>>();
    let shared = source.intersection(&candidate).count() as f64;
    (2.0 * shared) / (source.len() + candidate.len()) as f64
}

fn containment_score(left: &str, right: &str) -> f64 {
    if !left.contains(right) && !right.contains(left) {
        return 0.0;
    }
    let coverage = left.len().min(right.len()) as f64 / left.len().max(right.len()) as f64;
    0.72 + (0.2 * coverage)
}

fn anilist_candidate_score(source: &str, candidate: &Value) -> f64 {
    let mut titles = Vec::new();
    for path in ["/title/romaji", "/title/english", "/title/native"] {
        if let Some(title) = candidate.pointer(path).and_then(Value::as_str) {
            titles.push(title);
        }
    }
    if let Some(synonyms) = candidate.get("synonyms").and_then(Value::as_array) {
        titles.extend(synonyms.iter().filter_map(Value::as_str));
    }
    titles
        .into_iter()
        .map(|title| anilist_title_similarity(source, title))
        .fold(0.0, f64::max)
}

const METADATA_MATCH_MIN_SCORE: f64 = 0.95;
const METADATA_MATCH_TIE_EPSILON: f64 = 0.000_001;

pub(super) fn best_metadata_match(title: &str, response: &Value) -> Result<Option<Value>, String> {
    let mut seen = HashSet::new();
    let mut candidates = Vec::new();
    for key in ["exact", "normalized", "short"] {
        let path = format!("/data/{key}/media");
        for candidate in media_array(response, &path, "metadata search results")? {
            let id = candidate.get("id").and_then(Value::as_i64);
            if id.is_some_and(|id| seen.insert(id)) {
                candidates.push((anilist_candidate_score(title, candidate), candidate));
            }
        }
    }
    Ok(unique_match(&candidates))
}

fn unique_match(candidates: &[(f64, &Value)]) -> Option<Value> {
    let &(best_score, best) = candidates
        .iter()
        .max_by(|left, right| left.0.total_cmp(&right.0))?;
    let ties = candidates
        .iter()
        .filter(|(score, _)| (*score - best_score).abs() < METADATA_MATCH_TIE_EPSILON)
        .count();
    (best_score >= METADATA_MATCH_MIN_SCORE && ties == 1).then(|| best.clone())
}
