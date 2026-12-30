use super::{
    read_releases, releases_request, GithubAsset, GithubRelease, UpdateCheckResult,
    UpdateDownloadEvent, MAX_RELEASES_BYTES,
};
use tauri::http::Response;

pub fn release(tag: &str, assets: &[&str]) -> GithubRelease {
    GithubRelease {
        tag_name: tag.into(),
        draft: false,
        body: None,
        assets: assets.iter().map(|name| asset(tag, name)).collect(),
    }
}

fn asset(tag: &str, name: &str) -> GithubAsset {
    GithubAsset {
        name: name.into(),
        url: format!("https://example.com/{tag}/{name}"),
        size: 1,
        digest: Some(format!("sha256:{}", "a".repeat(64))),
    }
}

#[test]
fn queries_public_releases_without_credentials() {
    let request = releases_request(&reqwest::Client::new()).build().unwrap();
    assert_eq!(request.url().scheme(), "https");
    assert_eq!(request.url().host_str(), Some("api.github.com"));
    assert_eq!(
        request.url().path(),
        "/repos/Zundrium/StreamsPlease/releases"
    );
    assert!(!request
        .headers()
        .contains_key(reqwest::header::AUTHORIZATION));
}

#[test]
fn serializes_update_contract_as_camel_case() {
    let value = serde_json::to_value(UpdateCheckResult::Available {
        version: "0.2.0".into(),
        current_version: "0.1.0".into(),
        notes: None,
    })
    .unwrap();
    assert_eq!(value["status"], "available");
    assert_eq!(value["currentVersion"], "0.1.0");
}

#[test]
fn serializes_an_unknown_download_size_as_null() {
    let event = UpdateDownloadEvent::Started {
        content_length: None,
    };
    assert_eq!(
        serde_json::to_value(event).unwrap(),
        serde_json::json!({"event": "started", "data": {"contentLength": null}})
    );
}

#[tokio::test]
async fn accepts_release_metadata_through_the_size_limit() {
    let json = br#"[{"tag_name":"v1.2.3","draft":false,"assets":[]}]"#;
    let mut body = json.to_vec();
    body.resize(MAX_RELEASES_BYTES, b' ');
    let releases = read_releases(Response::new(body).into()).await.unwrap();
    assert_eq!(releases.len(), 1);
    assert_eq!(releases[0].tag_name, "v1.2.3");
}

#[tokio::test]
async fn rejects_oversized_release_metadata_before_decoding_json() {
    let response = Response::new(vec![b' '; MAX_RELEASES_BYTES + 1]);
    let error = read_releases(response.into()).await.err().unwrap();
    assert_eq!(error, "The GitHub releases response is too large.");
}

#[tokio::test]
async fn reports_malformed_release_metadata() {
    let response = Response::new("not JSON");
    let error = read_releases(response.into()).await.err().unwrap();
    assert!(error.contains("GitHub release information could not be read"));
}
