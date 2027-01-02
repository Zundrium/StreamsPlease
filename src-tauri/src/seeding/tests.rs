use std::path::Path;

use librqbit::TorrentStatsState;

use super::{
    cache::sanitize_session_database,
    ledger::{accumulate_upload, parse_ledger},
    normalize_info_hash,
    policy::{
        cache_limit, decide, plan_evictions, share_ratio, validate_target_ratio,
        validate_upload_limit, CacheItem, PolicyInput, SeedAction, DEFAULT_TARGET_RATIO,
        MAX_UPLOAD_LIMIT_BPS, MIN_UPLOAD_LIMIT_BPS,
    },
    snapshot::{TorrentSnapshot, Transfer},
    SeedingState,
};

const HASH: &str = "08ada5a7a6183aae1e09d831df6748d566095a10";

fn input(state: TorrentStatsState, paused: bool, finished: bool, ratio: f64) -> PolicyInput {
    PolicyInput {
        active: false,
        state,
        paused,
        finished,
        ratio,
    }
}

fn item(hash: &str, size_bytes: u64, last_active_at: u64, active: bool) -> CacheItem {
    CacheItem {
        info_hash: hash.into(),
        size_bytes,
        last_active_at,
        active,
    }
}

#[test]
fn normalizes_hex_info_hashes() {
    assert_eq!(
        normalize_info_hash(&HASH.to_uppercase()).as_deref(),
        Some(HASH)
    );
    assert!(normalize_info_hash("../media").is_none());
    assert!(normalize_info_hash(&HASH[..39]).is_none());
}

#[test]
fn validates_target_ratios() {
    assert_eq!(validate_target_ratio(1.5), Ok(1.5));
    assert!(validate_target_ratio(0.1).is_err());
    assert!(validate_target_ratio(f64::NAN).is_err());
    assert!(validate_target_ratio(11.0).is_err());
}

#[test]
fn validates_upload_limits() {
    assert_eq!(validate_upload_limit(None), Ok(None));
    assert_eq!(validate_upload_limit(Some(1_048_576)), Ok(Some(1_048_576)));
    assert_eq!(
        validate_upload_limit(Some(MIN_UPLOAD_LIMIT_BPS.into())),
        Ok(Some(MIN_UPLOAD_LIMIT_BPS))
    );
    assert!(validate_upload_limit(Some(16 * 1024)).is_err());
    assert!(validate_upload_limit(Some(u64::from(MAX_UPLOAD_LIMIT_BPS) + 1)).is_err());
    assert!(validate_upload_limit(Some(u64::MAX)).is_err());
}

#[test]
fn share_ratio_uses_episode_size() {
    assert_eq!(share_ratio(150, 100), 1.5);
    assert_eq!(share_ratio(150, 0), 0.0);
}

#[test]
fn accumulates_uploads_across_counter_resets() {
    assert_eq!(accumulate_upload(100, None, 40), 140);
    assert_eq!(accumulate_upload(140, Some(40), 90), 190);
    assert_eq!(accumulate_upload(190, Some(90), 10), 200);
    assert_eq!(accumulate_upload(200, Some(10), 10), 200);
}

#[test]
fn seeding_policy_keeps_active_streams() {
    let mut active = input(TorrentStatsState::Live, false, true, 5.0);
    active.active = true;
    assert_eq!(decide(active, 1.5), SeedAction::Keep);
}

#[test]
fn seeding_policy_removes_finished_episodes_at_target() {
    let seeding = input(TorrentStatsState::Live, false, true, 1.5);
    assert_eq!(decide(seeding, 1.5), SeedAction::Remove);
    let below = input(TorrentStatsState::Live, false, true, 1.49);
    assert_eq!(decide(below, 1.5), SeedAction::Keep);
    let paused = input(TorrentStatsState::Paused, true, true, 0.2);
    assert_eq!(decide(paused, 1.5), SeedAction::Resume);
}

#[test]
fn seeding_policy_pauses_partial_downloads() {
    let partial = input(TorrentStatsState::Live, false, false, 0.0);
    assert_eq!(decide(partial, 1.5), SeedAction::Pause);
    let cached = input(TorrentStatsState::Paused, true, false, 0.0);
    assert_eq!(decide(cached, 1.5), SeedAction::Keep);
    let checking = input(TorrentStatsState::Initializing, false, false, 0.0);
    assert_eq!(decide(checking, 1.5), SeedAction::Keep);
}

#[test]
fn cache_ceiling_leaves_headroom_and_counts_downloaded_bytes_once() {
    const GIB: u64 = 1024 * 1024 * 1024;
    assert_eq!(cache_limit(Some(120 * GIB), 0), 60 * GIB);
    assert_eq!(cache_limit(Some(20 * GIB), 0), 18 * GIB);
    assert_eq!(cache_limit(Some(8 * GIB), 12 * GIB), 18 * GIB);
    assert_eq!(cache_limit(Some(GIB), 0), 0);
    assert_eq!(cache_limit(Some(u64::MAX), GIB), 60 * GIB);
    assert_eq!(cache_limit(None, 0), 60 * GIB);
}

#[test]
fn evicts_least_recently_used_inactive_episodes() {
    let items = [
        item("a", 6, 30, true),
        item("b", 4, 10, false),
        item("c", 4, 20, false),
        item("d", 1, 5, false),
    ];
    assert!(plan_evictions(&items, 15).is_empty());
    assert_eq!(plan_evictions(&items, 10), vec!["d", "b"]);
    assert_eq!(plan_evictions(&items, 1), vec!["d", "b", "c"]);
}

#[test]
fn parses_ledgers_defensively() {
    let ledger = parse_ledger(&format!(
        r#"{{"targetRatio":42,"episodes":{{"{}":{{"name":"Ep","addedAt":1,"lastActiveAt":2,"uploadedBytes":3}},"bad":{{}}}}}}"#,
        HASH.to_uppercase()
    ));
    assert_eq!(ledger.target_ratio, DEFAULT_TARGET_RATIO);
    assert_eq!(ledger.upload_limit_bps, None);
    assert_eq!(ledger.episodes.len(), 1);
    let entry = &ledger.episodes[HASH];
    assert_eq!(entry.name.as_deref(), Some("Ep"));
    assert_eq!(entry.uploaded_bytes, 3);
    assert_eq!(parse_ledger("not json").episodes.len(), 0);
}

#[test]
fn ledger_accepts_only_valid_upload_limits() {
    assert_eq!(
        parse_ledger(r#"{"uploadLimitBps":524288,"episodes":{}}"#).upload_limit_bps,
        Some(524_288)
    );
    assert_eq!(
        parse_ledger(r#"{"uploadLimitBps":10,"episodes":{}}"#).upload_limit_bps,
        None
    );
}

fn session_database(download_dir: &Path) -> String {
    let missing = "f".repeat(40);
    serde_json::json!({
        "torrents": {
            "0": { "info_hash": HASH, "output_folder": download_dir.join(HASH), "is_paused": false },
            "1": { "info_hash": HASH, "output_folder": "C:/elsewhere", "is_paused": false },
            "2": { "info_hash": missing, "output_folder": download_dir.join(&missing), "is_paused": false }
        }
    })
    .to_string()
}

#[test]
fn sanitizes_session_database_entries() {
    let directory = tempfile::tempdir().unwrap();
    let session_dir = directory.path().join("session");
    let download_dir = directory.path().join("media");
    std::fs::create_dir_all(&session_dir).unwrap();
    std::fs::write(session_dir.join(format!("{HASH}.torrent")), b"d").unwrap();
    let source = session_database(&download_dir);
    let sanitized = sanitize_session_database(&source, &session_dir, &download_dir).unwrap();
    let value: serde_json::Value = serde_json::from_str(&sanitized).unwrap();
    let torrents = value["torrents"].as_object().unwrap();
    assert_eq!(torrents.len(), 1);
    assert!(torrents.contains_key("0"));
    assert!(sanitize_session_database("[]", &session_dir, Path::new("media")).is_none());
}

fn downloaded_transfer() -> Transfer {
    Transfer {
        size_bytes: 100,
        downloaded_bytes: 100,
        upload_speed_mbps: 0.25,
        peers: 3,
    }
}

fn completed_snapshot() -> TorrentSnapshot {
    TorrentSnapshot {
        id: 1,
        info_hash: HASH.to_owned(),
        name: Some("Episode 1".into()),
        state: TorrentStatsState::Live,
        paused: false,
        finished: true,
        transfer: downloaded_transfer(),
        session_uploaded_bytes: 50,
        error: None,
    }
}

fn overview_after_counter_reset() -> serde_json::Value {
    let mut inner = SeedingState::new(Default::default());
    let mut snapshot = completed_snapshot();
    inner.active.insert(HASH.to_owned());
    inner.record_uploads(std::slice::from_ref(&snapshot));
    inner.record_uploads(std::slice::from_ref(&snapshot));
    snapshot.session_uploaded_bytes = 10;
    inner.record_uploads(std::slice::from_ref(&snapshot));

    serde_json::to_value(inner.overview(&[snapshot], 123)).unwrap()
}

#[test]
fn overview_keeps_accumulated_uploads() {
    let overview = overview_after_counter_reset();
    assert_eq!(overview["cacheUsedBytes"], 100);
    assert_eq!(overview["cacheLimitBytes"], 123);
    assert_eq!(overview["totalUploadedBytes"], 60);
    assert_eq!(overview["uploadSpeedMbps"], 0.25);
}

#[test]
fn active_episode_serializes_flat_transfer_fields() {
    let overview = overview_after_counter_reset();
    let episode = &overview["episodes"][0];
    assert_eq!(episode["infoHash"], HASH);
    assert_eq!(episode["name"], "Episode 1");
    assert_eq!(episode["status"], "streaming");
    assert_eq!(episode["sizeBytes"], 100);
    assert_eq!(episode["downloadedBytes"], 100);
    assert_eq!(episode["uploadedBytes"], 60);
    assert_eq!(episode["ratio"], 0.6);
    assert_eq!(episode["uploadSpeedMbps"], 0.25);
    assert_eq!(episode["peers"], 3);
    assert!(episode.get("error").is_none());
    assert!(episode.get("transfer").is_none());
}

fn pending_stream() -> SeedingState {
    let mut inner = SeedingState::new(Default::default());
    inner.active.insert(HASH.to_string());
    inner
        .ledger
        .episodes
        .insert(HASH.to_string(), Default::default());
    inner.dirty = false;
    inner
}

#[test]
fn ledger_keeps_pending_streams_until_the_torrent_has_been_added() {
    let mut inner = pending_stream();
    inner.retain_managed(&[]);
    assert!(inner.ledger.episodes.contains_key(HASH));
    assert!(!inner.dirty);
    inner.active.clear();
    inner.retain_managed(&[]);
    assert!(inner.ledger.episodes.is_empty());
    assert!(inner.dirty);
}
