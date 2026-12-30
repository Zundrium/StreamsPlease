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
    let data = mixed_editions();
    let parsed = parse_segments(&data, 1567).unwrap();
    assert_eq!(
        serde_json::to_value(parsed).unwrap(),
        json!([
            { "kind": "opening", "start": 6.576, "end": 96.576 },
            { "kind": "ending", "start": 1460.0, "end": 1550.0 }
        ])
    );
}

fn mixed_editions() -> Value {
    json!({ "found": true, "results": [
        marker("ed", 1460.0, 1550.0, 1561.0),
        marker("op", 10.0, 100.0, 1560.0),
        marker("op", 6.576, 96.576, 1566.565),
        marker("mixed-op", 0.0, 110.0, 1567.0)
    ]})
}

#[test]
fn invalid_intervals_do_not_become_markers() {
    let bad = json!({ "found": true, "results": [
        null, {}, marker("op", -1.0, 10.0, 1440.0), marker("ed", 1400.0, 1450.0, 1440.0),
        marker("op", 0.0, 90.0, 1510.0), marker("op", 0.0, 501.0, 1440.0),
        marker("ed", 1300.0, 1299.0, 1440.0), marker("recap", 0.0, 60.0, 1440.0)
    ]});
    assert!(parse_segments(&bad, 1440).unwrap().is_empty());
}

#[test]
fn overlaps_and_missing_results_are_rejected() {
    let overlap = json!({ "found": true, "results": [
        marker("op", 0.0, 90.0, 1440.0), marker("ed", 89.0, 120.0, 1440.0)
    ]});
    assert!(parse_segments(&overlap, 1440).unwrap().is_empty());
    assert!(parse_segments(&json!({"found": true}), 1440).is_err());
}

#[test]
fn missing_episodes_have_no_markers() {
    let missing = ProviderResponse {
        status: StatusCode::NOT_FOUND,
        retry_after: None,
        body: vec![],
    };
    let data = interpret_response(&POLICY, &missing).unwrap();
    assert!(parse_segments(&data, 1440).unwrap().is_empty());
}
