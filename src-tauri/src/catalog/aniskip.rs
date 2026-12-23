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
    label: "AniSkip",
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
    let duration = f64::from(duration);
    let mut segments = Vec::new();
    for (code, kind) in [("op", SegmentKind::Opening), ("ed", SegmentKind::Ending)] {
        let closest = results
            .iter()
            .filter(|item| item["skipType"] == code)
            .filter_map(|item| {
                let length = item["episodeLength"].as_f64()?;
                let start = item["interval"]["startTime"].as_f64()?;
                let end = item["interval"]["endTime"].as_f64()?;
                let difference = (length - duration).abs();
                if difference > 10.0
                    || start < 0.0
                    || end > length + 1.0
                    || end > duration + 1.0
                    || !(5.0..=300.0).contains(&(end - start))
                    || end - start > duration / 2.0
                {
                    return None;
                }
                Some((difference, start, end.min(duration)))
            })
            .min_by(|a, b| a.0.total_cmp(&b.0));
        if let Some((_, start, end)) = closest {
            segments.push(EpisodeSegment { kind, start, end });
        }
    }
    if segments.len() == 2 && segments[0].end > segments[1].start {
        segments.clear();
    }
    Ok(segments)
}

#[tauri::command]
pub async fn episode_segments(
    state: State<'_, CatalogState>,
    anilist_id: i64,
    episode: u32,
    duration: u32,
) -> Result<Vec<EpisodeSegment>, String> {
    validate_request(anilist_id, episode, duration)?;
    let Some(value) = state.anilist.metadata_by_id(anilist_id).await? else {
        return Ok(Vec::new());
    };
    let media = CatalogMedia::from_anilist(value)?;
    if media.id != anilist_id
        || media
            .episodes
            .is_some_and(|count| i64::from(episode) > count)
    {
        return Ok(Vec::new());
    }
    let Some(mal_id) = media.id_mal else {
        return Ok(Vec::new());
    };
    let url = times_url(mal_id, episode, duration)?;
    parse_segments(&state.aniskip.get_json(url).await?, duration)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn marker(code: &str, start: f64, end: f64, length: f64) -> Value {
        json!({
            "skipType": code, "episodeLength": length,
            "interval": { "startTime": start, "endTime": end }
        })
    }

    #[test]
    fn only_valid_numbers_can_reach_the_fixed_endpoint() {
        assert_eq!(
            times_url(52991, 2, 1567).unwrap().as_str(),
            "https://api.aniskip.com/v2/skip-times/52991/2?types=op&types=ed&episodeLength=1567"
        );
        for id in [-1, 0, i64::MAX] {
            assert!(times_url(id, 1, 1440).is_err());
        }
        assert!(times_url(1, 0, 1440).is_err());
        assert!(times_url(1, 100_000, 1440).is_err());
        assert!(times_url(1, 1, 0).is_err());
        assert!(times_url(1, 1, 86_401).is_err());
    }

    #[test]
    fn closest_edition_wins_and_post_credits_scenes_stay_outside_the_ending() {
        let data = json!({ "found": true, "results": [
            marker("ed", 1460.0, 1550.0, 1561.0),
            marker("op", 10.0, 100.0, 1560.0),
            marker("op", 6.576, 96.576, 1566.565),
            marker("mixed-op", 0.0, 110.0, 1567.0)
        ]});
        let parsed = parse_segments(&data, 1567).unwrap();
        assert_eq!(
            serde_json::to_value(parsed).unwrap(),
            json!([
                { "kind": "opening", "start": 6.576, "end": 96.576 },
                { "kind": "ending", "start": 1460.0, "end": 1550.0 }
            ])
        );
    }

    #[test]
    fn untrusted_or_conflicting_intervals_do_not_become_markers() {
        let bad = json!({ "found": true, "results": [
            null, {}, marker("op", -1.0, 10.0, 1440.0), marker("ed", 1400.0, 1450.0, 1440.0),
            marker("op", 0.0, 90.0, 1510.0), marker("op", 0.0, 501.0, 1440.0),
            marker("ed", 1300.0, 1299.0, 1440.0), marker("recap", 0.0, 60.0, 1440.0)
        ]});
        assert!(parse_segments(&bad, 1440).unwrap().is_empty());
        let overlap = json!({ "found": true, "results": [
            marker("op", 0.0, 90.0, 1440.0), marker("ed", 89.0, 120.0, 1440.0)
        ]});
        assert!(parse_segments(&overlap, 1440).unwrap().is_empty());
        assert!(parse_segments(&json!({"found": true}), 1440).is_err());
        let missing = ProviderResponse {
            status: StatusCode::NOT_FOUND,
            retry_after: None,
            body: vec![],
        };
        let data = interpret_response(&POLICY, &missing).unwrap();
        assert!(parse_segments(&data, 1440).unwrap().is_empty());
    }
}
