use std::time::Duration;

use reqwest::{StatusCode, Url};
use serde::Serialize;
use serde_json::Value;
use tauri::State;

use super::{
    http::{
        interpret_json, ProviderFailure, ProviderHttp, ProviderPolicy, ProviderResponse,
        NETWORK_COOLDOWN,
    },
    valid_catalog_id, CatalogMedia, CatalogState,
};

static POLICY: ProviderPolicy = ProviderPolicy {
    label: std::borrow::Cow::Borrowed("AniSkip"),
    accept: "application/json",
    max_concurrent_requests: 1,
    request_interval: Duration::from_secs(1),
    cache_ttl: Duration::from_secs(3600),
    cache_limit: 64,
    max_response_bytes: 32 * 1024,
    network_cooldown: Some(NETWORK_COOLDOWN),
    interpret: interpret_response,
};

pub(super) fn client() -> Result<ProviderHttp, String> {
    let http = reqwest::Client::builder()
        .user_agent(concat!("StreamsPlease/", env!("CARGO_PKG_VERSION")))
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(|error| error.to_string())?;
    Ok(ProviderHttp::new(http, &POLICY))
}

fn interpret_response(
    policy: &ProviderPolicy,
    response: &ProviderResponse,
) -> Result<Value, ProviderFailure> {
    if response.status == StatusCode::NOT_FOUND {
        return Ok(serde_json::json!({ "found": false }));
    }
    interpret_json(policy, response)
}

fn validate_request(id: i64, episode: u32, duration: u32) -> Result<(), String> {
    if !valid_catalog_id(id)
        || !(1..=99_999).contains(&episode)
        || !(1..=86_400).contains(&duration)
    {
        return Err("Invalid series, episode number or duration for episode markers.".into());
    }
    Ok(())
}

fn times_url(mal_id: i64, episode: u32, duration: u32) -> Result<Url, String> {
    validate_request(mal_id, episode, duration)?;
    let mut url = Url::parse(&format!(
        "https://api.aniskip.com/v2/skip-times/{mal_id}/{episode}"
    ))
    .map_err(|error| format!("Could not prepare the AniSkip request: {error}"))?;
    url.query_pairs_mut()
        .append_pair("types", "op")
        .append_pair("types", "ed")
        .append_pair("episodeLength", &duration.to_string());
    Ok(url)
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum SegmentKind {
    Opening,
    Ending,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct EpisodeSegment {
    kind: SegmentKind,
    start: f64,
    end: f64,
}

fn parse_segments(data: &Value, duration: u32) -> Result<Vec<EpisodeSegment>, String> {
    if data["found"] == false {
        return Ok(Vec::new());
    }
    let results = data["results"]
        .as_array()
        .filter(|items| data["found"] == true && items.len() <= 32)
        .ok_or("AniSkip returned invalid episode markers.")?;
    Ok(select_segments(results, f64::from(duration)))
}

fn select_segments(results: &[Value], duration: f64) -> Vec<EpisodeSegment> {
    let mut segments = Vec::new();
    for (code, kind) in [("op", SegmentKind::Opening), ("ed", SegmentKind::Ending)] {
        let closest = results
            .iter()
            .filter(|item| item["skipType"] == code)
            .filter_map(|item| interval(item, duration))
            .min_by(|a, b| a.0.total_cmp(&b.0));
        if let Some((_, start, end)) = closest {
            segments.push(EpisodeSegment { kind, start, end });
        }
    }
    reject_overlaps(segments)
}

fn reject_overlaps(mut segments: Vec<EpisodeSegment>) -> Vec<EpisodeSegment> {
    if segments.len() == 2 && segments[0].end > segments[1].start {
        segments.clear();
    }
    segments
}

fn interval(item: &Value, duration: f64) -> Option<(f64, f64, f64)> {
    let length = item["episodeLength"].as_f64()?;
    let start = item["interval"]["startTime"].as_f64()?;
    let end = item["interval"]["endTime"].as_f64()?;
    let difference = (length - duration).abs();
    if difference > 10.0
        || start < 0.0
        || end > length.min(duration) + 1.0
        || !(5.0..=300.0).contains(&(end - start))
        || end - start > duration / 2.0
    {
        return None;
    }
    Some((difference, start, end.min(duration)))
}

async fn episode_mal_id(
    state: &CatalogState,
    id: i64,
    episode: u32,
) -> Result<Option<i64>, String> {
    let Some(value) = state.anilist.metadata_by_id(id).await? else {
        return Ok(None);
    };
    let media = CatalogMedia::from_anilist(value)?;
    let count = media.episodes;
    if media.id != id || count.is_some_and(|count| i64::from(episode) > count) {
        return Ok(None);
    }
    Ok(media.id_mal)
}

#[tauri::command]
pub async fn episode_segments(
    state: State<'_, CatalogState>,
    anilist_id: i64,
    episode: u32,
    duration: u32,
) -> Result<Vec<EpisodeSegment>, String> {
    validate_request(anilist_id, episode, duration)?;
    let Some(mal_id) = episode_mal_id(&state, anilist_id, episode).await? else {
        return Ok(Vec::new());
    };
    let url = times_url(mal_id, episode, duration)?;
    parse_segments(&state.aniskip.get_json(url).await?, duration)
}

#[cfg(test)]
mod tests;
