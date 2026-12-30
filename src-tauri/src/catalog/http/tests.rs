use std::time::{Duration, Instant};

use reqwest::StatusCode;
use serde_json::json;

use super::{
    interpret_json, rate_limit_cooldown, retry_after_seconds, Penalty, ProviderHttp,
    ProviderPolicy, ProviderResponse, RequestControl, NETWORK_COOLDOWN, REJECTED_COOLDOWN,
};

static TEST_POLICY: ProviderPolicy = ProviderPolicy {
    label: std::borrow::Cow::Borrowed("Example"),
    accept: "application/json",
    max_concurrent_requests: 1,
    request_interval: Duration::from_millis(1_000),
    cache_ttl: Duration::from_secs(60),
    cache_limit: 2,
    max_response_bytes: 4,
    network_cooldown: Some(NETWORK_COOLDOWN),
    interpret: interpret_json,
};

fn response(status: StatusCode, retry_after: Option<&str>, body: &[u8]) -> ProviderResponse {
    ProviderResponse {
        status,
        retry_after: retry_after.map(str::to_owned),
        body: body.to_vec(),
    }
}

#[test]
fn parses_and_bounds_retry_after_headers() {
    assert_eq!(retry_after_seconds(Some(" 42 ")), Some(42));
    assert_eq!(retry_after_seconds(Some("0")), Some(1));
    assert_eq!(retry_after_seconds(Some("9999")), Some(300));
    assert_eq!(retry_after_seconds(Some("soon")), None);
    assert_eq!(retry_after_seconds(None), None);
    assert_eq!(rate_limit_cooldown(Some("0")), Duration::from_secs(1));
    assert_eq!(rate_limit_cooldown(Some("9999")), Duration::from_secs(300));
    assert_eq!(rate_limit_cooldown(None), Duration::from_secs(30));
}

fn populated_cache(now: Instant) -> RequestControl {
    let mut control = RequestControl::new(now);
    for (offset, key) in ["a", "b", "c"].into_iter().enumerate() {
        let saved_at = now + Duration::from_secs(offset as u64);
        control.store(key.into(), json!(offset + 1), &TEST_POLICY, saved_at);
    }
    control
}

#[test]
fn expires_and_trims_cached_responses() {
    let now = Instant::now();
    let mut control = populated_cache(now);
    let at = |seconds| now + Duration::from_secs(seconds);
    assert_eq!(control.cache_len(), 2);
    assert_eq!(control.cached("a", at(2)), None);
    assert_eq!(control.cached("b", at(2)), Some(json!(2)));
    assert_eq!(control.cached("b", at(61)), None);
    assert_eq!(control.cached("c", at(61)), Some(json!(3)));
    assert_eq!(control.cached("c", at(62)), None);
    assert_eq!(control.cache_len(), 0);
}

#[test]
fn spaces_out_concurrent_reservations() {
    let now = Instant::now();
    let mut control = RequestControl::new(now);
    assert_eq!(control.reserve(&TEST_POLICY, now).unwrap(), Duration::ZERO);
    assert_eq!(
        control.reserve(&TEST_POLICY, now).unwrap(),
        Duration::from_secs(1)
    );
    assert_eq!(
        control
            .reserve(&TEST_POLICY, now + Duration::from_millis(1_500))
            .unwrap(),
        Duration::from_millis(500)
    );
}

#[test]
fn cooldowns_round_waits_up_and_expire() {
    let now = Instant::now();
    let mut control = RequestControl::new(now);
    control.penalize(Penalty::Cooldown(Duration::from_secs(30)), "ignored", now);
    assert_eq!(
        control
            .reserve(&TEST_POLICY, now + Duration::from_millis(500))
            .unwrap_err(),
        "Example requests are cooling down. Try again in 30 seconds."
    );
    assert!(control
        .ensure_available("Example", now + Duration::from_secs(31))
        .is_ok());
}

#[test]
fn blocks_override_existing_cooldowns_until_expiry() {
    let now = Instant::now();
    let mut control = RequestControl::new(now);
    control.penalize(Penalty::Cooldown(Duration::from_secs(30)), "ignored", now);
    control.penalize(Penalty::Block(Duration::from_secs(60)), "Blocked.", now);
    assert_eq!(
        control
            .ensure_available("Example", now + Duration::from_secs(59))
            .unwrap_err(),
        "Blocked."
    );
    assert!(control
        .ensure_available("Example", now + Duration::from_secs(60))
        .is_ok());
}

#[test]
fn rate_limits_use_the_provider_retry_after() {
    let rate_limited = interpret_json(
        &TEST_POLICY,
        &response(StatusCode::TOO_MANY_REQUESTS, Some("12"), b""),
    )
    .unwrap_err();
    assert_eq!(
        rate_limited.penalty,
        Some(Penalty::Cooldown(Duration::from_secs(12)))
    );
    assert!(rate_limited.message.contains("Try again in 12 seconds"));
}

#[test]
fn forbidden_requests_use_the_rejection_cooldown() {
    let forbidden =
        interpret_json(&TEST_POLICY, &response(StatusCode::FORBIDDEN, None, b"")).unwrap_err();
    assert_eq!(
        forbidden.penalty,
        Some(Penalty::Cooldown(REJECTED_COOLDOWN))
    );
    assert!(forbidden.message.contains("HTTP 403"));
}

#[test]
fn server_errors_set_a_one_minute_cooldown() {
    let server =
        interpret_json(&TEST_POLICY, &response(StatusCode::BAD_GATEWAY, None, b"")).unwrap_err();
    assert_eq!(
        server.penalty,
        Some(Penalty::Cooldown(Duration::from_secs(60)))
    );
}

#[test]
fn missing_resources_do_not_penalize_other_requests() {
    let missing =
        interpret_json(&TEST_POLICY, &response(StatusCode::NOT_FOUND, None, b"")).unwrap_err();
    assert_eq!(missing.penalty, None);
    assert_eq!(
        missing.message,
        "Example returned an HTTP 404 Not Found error."
    );
}

#[test]
fn invalid_json_triggers_the_network_cooldown() {
    let invalid =
        interpret_json(&TEST_POLICY, &response(StatusCode::OK, None, b"nope")).unwrap_err();
    assert_eq!(invalid.penalty, Some(Penalty::Cooldown(NETWORK_COOLDOWN)));
    assert!(invalid.message.starts_with("Example returned invalid JSON"));
    assert!(invalid.message.ends_with("will not retry automatically."));
}

#[test]
fn successful_responses_return_parsed_json() {
    assert_eq!(
        interpret_json(&TEST_POLICY, &response(StatusCode::OK, None, b"{\"a\":1}")).unwrap(),
        json!({ "a": 1 })
    );
}

#[tokio::test]
async fn network_errors_leave_out_the_request_url() {
    let http = ProviderHttp::new(reqwest::Client::new(), &TEST_POLICY);
    let url = "http://127.0.0.1:1/feed?key=secret".parse().unwrap();
    let error = http.get_json(url).await.unwrap_err();
    assert!(error.contains("Example is unreachable"), "{error}");
    assert!(!error.contains("secret") && !error.contains("127.0.0.1"));
}
