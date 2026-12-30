use super::latest_manifest_url;
use crate::updates::tests::release;

#[test]
fn finds_manifest_in_latest_completed_release() {
    let mut draft = release("v0.3.0", &["latest.json"]);
    draft.draft = true;
    let releases = vec![draft, release("v0.2.0", &["latest.json"])];
    assert_eq!(
        latest_manifest_url(releases).as_deref(),
        Some("https://example.com/v0.2.0/latest.json")
    );
}
