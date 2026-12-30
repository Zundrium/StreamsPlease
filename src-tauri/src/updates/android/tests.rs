use super::{apk_architecture, newest_update, parse_sha256, parse_version};
use crate::updates::tests::release;

fn arm64_releases() -> Vec<crate::updates::GithubRelease> {
    let mut draft = release("v2.15.0", &["StreamsPlease-2.15.0-android-arm64.apk"]);
    draft.draft = true;
    vec![
        draft,
        release("v2.14.0", &["latest.json"]),
        release("v2.13.0", &["StreamsPlease-2.13.0-android-arm64.apk"]),
        release("v2.12.0", &["StreamsPlease-2.12.0-android-arm64.apk"]),
    ]
}

#[test]
fn picks_the_newest_release_with_a_matching_apk() {
    let update = newest_update(arm64_releases(), (2, 12, 0, true), "arm64").unwrap();
    assert_eq!(update.version, "2.13.0");
    assert_eq!(update.size, 1);
    assert!(update.notes.is_none());
    assert!(update.url.ends_with("android-arm64.apk"));
    assert_eq!(update.sha256.len(), 64);
}

#[test]
fn offers_the_final_release_to_a_prerelease_only() {
    let releases = || {
        vec![release(
            "v2.13.0",
            &["StreamsPlease-2.13.0-android-arm.apk"],
        )]
    };
    assert!(newest_update(releases(), (2, 13, 0, false), "arm").is_some());
    assert!(newest_update(releases(), (2, 13, 0, true), "arm").is_none());
    assert!(newest_update(releases(), (2, 14, 0, true), "arm").is_none());
}

#[test]
fn rejects_malformed_release_data() {
    for tag in ["2.13.0", "v2.13", "v2.13.0.1", "v2.13.0-rc.1"] {
        assert!(parse_version(tag).is_none());
    }
    assert!(parse_sha256("sha256:abc").is_none());
    assert!(parse_sha256(&"a".repeat(64)).is_none());
    assert_eq!(apk_architecture("aarch64"), Some("arm64"));
    assert!(apk_architecture("riscv64").is_none());
}

#[test]
fn batches_progress_and_requires_the_reported_apk_size() {
    use super::progress::DownloadProgress;

    let mut progress = DownloadProgress::default();
    progress.receive(524_288, 1_048_576).unwrap();
    assert_eq!(progress.take_batch(), None);
    progress.receive(524_288, 1_048_576).unwrap();
    assert_eq!(progress.take_batch(), Some(1_048_576));
    assert_eq!(progress.take_batch(), None);
    progress.finish(1_048_576).unwrap();
    assert!(DownloadProgress::default().finish(1).is_err());
    assert!(DownloadProgress::default().receive(2, 1).is_err());
}
