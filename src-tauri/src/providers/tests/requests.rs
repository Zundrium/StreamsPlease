use super::super::{
    http::{config_url, first_success},
    template::build,
};

const HOST: &str = "index.example.com";

fn url(template: &str, value: &str) -> Result<String, String> {
    let query = [("q".to_owned(), "{query}".to_owned())];
    let hosts = [HOST.to_owned()];
    build(template, &query, &[("query", value)], &hosts).map(String::from)
}

#[test]
fn placeholders_are_encoded_in_paths_and_queries() {
    assert_eq!(
        url("https://index.example.com/find/{query}", "a/b?c=1&d#é").unwrap(),
        "https://index.example.com/find/a%2Fb%3Fc%3D1%26d%23%C3%A9?q=a%2Fb%3Fc%3D1%26d%23%C3%A9"
    );
    assert_eq!(
        url("https://index.example.com/", "Two & Four {query}").unwrap(),
        "https://index.example.com/?q=Two+%26+Four+%7Bquery%7D"
    );
}

#[test]
fn placeholders_cannot_leave_their_path_segment_or_host() {
    let template = "https://index.example.com/find/{query}";
    for value in ["..", "."] {
        assert!(url(template, value).is_err());
        assert!(url("https://index.example.com/{query}", value).is_err());
    }
    for value in ["@evil.example.org", "//evil.example.org", "%2e%2e/"] {
        let url = url(template, value).unwrap();
        assert!(url.starts_with("https://index.example.com/find/"), "{url}");
    }
    assert!(url("https://{query}/", "evil.example.org").is_err());
}

#[tokio::test]
async fn later_attempts_run_only_after_a_failure() {
    let run = |results: [Result<u8, &'static str>; 3]| {
        let results = results.map(|result| async move { result.map_err(str::to_owned) });
        first_success(results.into_iter())
    };
    assert_eq!(run([Err("a"), Ok(2), Ok(3)]).await, Ok(2));
    assert_eq!(run([Ok(1), Err("b"), Ok(3)]).await, Ok(1));
    assert_eq!(run([Err("a"), Err("b"), Err("c")]).await, Err("a".into()));
}

const PRIVATE_LINKS: &[&str] = &[
    "http://example.com/a.json",
    "https://user:secret@example.com/a.json",
    "https://127.0.0.1/a.json",
    "https://[::1]/a.json",
    "https://192.168.0.2/secret",
    "file:///C:/a.json",
    "secret",
];

#[test]
fn configuration_links_must_be_public_https() {
    assert!(config_url(" https://example.com/sources.json?key=1 ").is_ok());
    for link in PRIVATE_LINKS {
        let error = config_url(link).unwrap_err();
        assert!(
            !error.contains("secret") && !error.contains("192."),
            "{error}"
        );
    }
}
