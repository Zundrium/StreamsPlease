use serde_json::json;

use super::{
    active, changed, fixture, many_providers, with_patterns, Active, FIXTURE, LARGE_PATTERN,
};
use crate::{catalog::CatalogCategory, providers::store::ProviderSummary};

const SEARCH: &str = "/providers/1/search/attempts/0";
const SEARCH_PATH: &str = "providers[1].search.attempts[0]";

fn rejects(pointer: &str, value: serde_json::Value, expected: &str) {
    let error = Active::parse(&changed(pointer, value)).err().unwrap();
    assert!(error.contains(expected), "{pointer}: {error}");
}

#[test]
fn reads_a_document_and_its_defaults() {
    let active = active();
    assert_eq!(active.name, "Example sources");
    assert!(active.providers[0].config.enabled);
    assert_eq!(active.providers[0].prefix.as_deref(), Some(""));
    assert_eq!(active.providers[1].prefix, None);
    let limits = active.providers[1].config.limits.clamped();
    assert_eq!((limits.interval_ms, limits.max_results), (750, 75));
}

#[test]
fn a_category_is_optional_and_reaches_the_summary() {
    let category = |document: &str| {
        let active = Active::parse(document).unwrap();
        ProviderSummary::new(&active.providers[1]).category
    };
    assert_eq!(category(FIXTURE), CatalogCategory::Anime);
    let general = changed("/providers/1/category", json!("general"));
    assert_eq!(category(&general), CatalogCategory::General);
    rejects("/providers/1/category", json!("music"), "category: unknown");
}

#[test]
fn names_the_path_of_unknown_and_mistyped_fields() {
    rejects("/providers/1/cookies", json!(1), "providers[1].cookies: ");
    rejects("/providers/1/label", json!(4), "providers[1].label: ");
    let path = format!("{SEARCH}/parse/fields/title/regex");
    let expected = format!("{SEARCH_PATH}.parse.fields.title.regex: is not");
    rejects(&path, json!("("), &expected);
    rejects(&path, json!("a".repeat(513)), "is longer than");
    rejects(&path, json!("(?:\\w{500}){500}"), "is not a supported");
    let headers = format!("{SEARCH}/headers");
    rejects(
        &headers,
        json!({ "Cookie": "a=b" }),
        ".headers.?: unknown variant `Cookie`",
    );
}

#[test]
fn checks_format_version_and_size_before_fields() {
    rejects("/version", json!(2), "version: this app supports version 1");
    rejects("/format", json!("other"), "format: must be");
    let large = format!("{FIXTURE}{}", " ".repeat(256 * 1024));
    let error = Active::parse(&large).err().unwrap();
    assert!(error.contains("larger than 256 KB"));
    assert!(Active::parse("<html>").err().unwrap().contains("not valid"));
}

type Case = (&'static str, &'static str, &'static str);
const IDENTITY_CASES: &[Case] = &[
    ("/providers", "[]", "providers: must hold 1 to 16"),
    (
        "/providers/1/search/attempts",
        "[]",
        "attempts: must hold 1 to 4",
    ),
    ("/providers/1/id", r#""Not valid""#, "providers[1].id: must"),
    (
        "/providers/1/id",
        r#""archive""#,
        "providers[1].id: is already",
    ),
    ("/providers/1/search", "null", "needs search or archive"),
    (
        "/providers/1/torrentFile",
        "null",
        "releasePage: needs torrentFile",
    ),
];
const PARSE_CASES: &[Case] = &[
    ("/items", r#""a[[""#, "items: is not a supported CSS"),
    ("/type", r#""json""#, "parse.items: must be a JSON pointer"),
    ("/fields/episode", "{}", "fields.episode: is not a field"),
    ("/fields/title", r#"{"key":1}"#, "fields.title.key: "),
    (
        "/where",
        r#"[{"field":"size","equals":"1"}]"#,
        "where[0].field: is not in fields",
    ),
    ("/where", r#"[{"field":"title"}]"#, "where[0]: needs either"),
];

fn rejects_all(parent: &str, cases: &[Case]) {
    for (pointer, value, expected) in cases {
        let value = serde_json::from_str(value).unwrap();
        rejects(&format!("{parent}{pointer}"), value, expected);
    }
}

#[test]
fn bounds_providers_attempts_and_identities() {
    let provider = fixture()["providers"][1].clone();
    let many = vec![provider; 17];
    rejects("/providers", json!(many), "providers: must hold 1 to 16");
    rejects_all("", IDENTITY_CASES);
}

#[test]
fn page_prefixes_are_unique_and_not_reserved() {
    let mut second = fixture()["providers"][0].clone();
    second["id"] = "second".into();
    let expected = "providers[1].archive.pagePrefix: is already used";
    rejects("/providers/1", second.clone(), expected);
    for prefix in ["torrent-", "imdb-"] {
        second["archive"]["pagePrefix"] = prefix.into();
        rejects("/providers/1", second.clone(), "pagePrefix: is reserved");
    }
    second["archive"]["pagePrefix"] = json!(null);
    let active = Active::parse(&changed("/providers/1", second)).unwrap();
    assert_eq!(active.providers[1].prefix.as_deref(), Some("second--"));
}

const ESCAPING_URLS: &[&str] = &[
    "http://index.example.com/",
    "https://other.example.com/",
    "https://user:pass@index.example.com/",
    "https://index.example.com:8443/",
    "https://{query}.example.com/",
    "https://index.example.com{query}/",
    "https://index.example.com@evil.example.org/",
    "https://index.example.com\\@evil.example.org/",
    "https://index.example.com/{slug}",
    "https://index.example.com/{query",
];

#[test]
fn request_urls_stay_on_the_listed_hosts() {
    let path = format!("{SEARCH}/url");
    for url in ESCAPING_URLS {
        rejects(&path, json!(url), &format!("{SEARCH_PATH}.url: "));
    }
}

const PRIVATE_HOSTS: &[&str] = &[
    "127.0.0.1",
    "192.168.1.1",
    "localhost",
    "[::1]",
    "Index.example.com",
    "index.example.com/path",
    "index.example.com:443",
];

#[test]
fn hosts_and_trackers_must_be_public() {
    for host in PRIVATE_HOSTS {
        let expected = "providers[1].hosts[0]: ";
        rejects("/providers/1/hosts", json!([host]), expected);
    }
    let private = json!(["udp://10.0.0.1:1/announce"]);
    let expected = "providers[1].trackers[0]: ";
    rejects("/providers/1/trackers", private, expected);
}

#[test]
fn parse_rules_match_their_type_and_operation() {
    rejects_all(&format!("{SEARCH}/parse"), PARSE_CASES);
}

#[test]
fn limits_are_clamped_to_native_bounds() {
    let limits = json!({ "intervalMs": 0, "concurrency": 99, "maxBytes": 999_999_999_u64 });
    let active = Active::parse(&changed("/providers/1/limits", limits)).unwrap();
    let limits = active.providers[1].config.limits.clamped();
    assert_eq!((limits.interval_ms, limits.concurrency), (100, 4));
    assert_eq!(limits.max_bytes, 8 * 1024 * 1024);
}

#[test]
fn regular_expressions_share_a_count_and_size_budget() {
    assert!(Active::parse(&many_providers(&["a"; 1])).is_ok());
    let error = Active::parse(&many_providers(&["a"; 2])).err().unwrap();
    assert!(error.contains("more than 128 regular expressions"));
    let large = many_providers(&[LARGE_PATTERN]);
    let error = Active::parse(&large).err().unwrap();
    assert!(error.contains("].matches: makes the regular"), "{error}");
}

#[test]
fn structure_is_checked_before_patterns_compile() {
    let mut provider = with_patterns(&["("]);
    provider["label"] = "".into();
    rejects("/providers/1", provider, "providers[1].label: must be");
    let expected = format!("{SEARCH_PATH}.parse.where[1].matches: is not");
    rejects("/providers/1", with_patterns(&["("]), &expected);
    let ids = "/providers/1/torrentFile/idPattern";
    let expected = "providers[1].torrentFile.idPattern: is not";
    rejects(ids, json!("1)|(2"), expected);
}
