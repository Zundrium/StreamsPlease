use serde_json::{json, Value};

use super::{
    super::{
        archive::{
            complete_show, read_index, read_releases, read_schedule, read_show, ShowQuery,
            ShowRequest,
        },
        config::Archive,
    },
    active, changed, empty_week, fixture, magnet, read, Active,
};
use crate::catalog::show_metadata::MetadataRequest;

fn archive(active: &Active) -> &Archive {
    active.providers[0].config.archive.as_ref().unwrap()
}

fn releases(body: &Value) -> Result<Value, String> {
    let active = active();
    let attempt = &archive(&active).releases.attempts[0];
    read(attempt, read_releases, &body.to_string())
}

fn release() -> Value {
    json!({
        "episode": "01",
        "show": "Sky",
        "time": "New",
        "date": "Fri, 27 Nov 2026 18:57:57 +0000",
        "files": [{ "res": 1080, "magnet": magnet() }]
    })
}

#[test]
fn index_links_are_unique_sorted_and_limited_to_show_pages() {
    let page = r#"<a href="/shows/sky/">sky <b>Two</b></a><a href="/shows/86-six">86 &#8211; Six</a>
        <a href="/shows/sky">Duplicate</a><a href="/about">About</a><a href="/shows/Bad">Bad</a>"#;
    let active = active();
    let shows = read(&archive(&active).index.attempts[0], read_index, page).unwrap();
    let expected = json!([
        { "title": "86 \u{2013} Six", "page": "86-six" },
        { "title": "sky Two", "page": "sky" }
    ]);
    assert_eq!(shows, expected);
}

#[test]
fn show_pages_need_their_required_id() {
    let active = active();
    let attempt = &archive(&active).show.attempts[0];
    let page = r#"<h1>Sky &amp; Sea</h1><div class="synopsis"><p>One.</p><p>Two.</p></div>
        <img class="cover" src="/a.jpg"><table id="releases" data-id="41"></table>"#;
    let show = read(attempt, read_show, page).unwrap();
    assert_eq!(show["showId"], "41");
    assert_eq!(show["title"], "Sky & Sea");
    assert_eq!(show["synopsis"], "One.");
    assert_eq!(show["imageUrl"], "https://archive.example.com/a.jpg");
    let error = read(attempt, read_show, "<h1>Blocked</h1>").unwrap_err();
    assert!(error.contains("did not return the showId field"));
}

#[test]
fn object_keys_name_the_group_and_release() {
    let shows = releases(&json!({ "episode": { "Sky - 01": release() }, "batch": [] })).unwrap();
    let episode = &shows["episode"]["Sky - 01"];
    assert_eq!(episode["release_date"], "Fri, 27 Nov 2026 18:57:57 +0000");
    assert_eq!(episode["downloads"][0]["res"], "1080");
    assert_eq!(episode["downloads"][0]["torrent"], "");
    assert_eq!(shows["batch"], json!({}));
}

#[test]
fn empty_releases_are_valid_and_malformed_releases_are_not() {
    let empty = releases(&json!({ "episode": [], "batch": {} })).unwrap();
    assert_eq!(empty, json!({ "episode": {}, "batch": {} }));
    assert!(releases(&json!({ "error": true })).is_err());
    let mut broken = release();
    broken["files"] = json!([]);
    assert!(releases(&json!({ "episode": { "a": broken } })).is_err());
}

const WEEK: &str = r#"{ "week": { "mon": [
    { "title": "Sky", "slug": "sky", "image": "/a.jpg", "time": "10:00" },
    { "title": "New", "slug": "", "time": "" }
], "sun": [] } }"#;

#[test]
fn schedules_map_days_and_resolve_images() {
    let active = active();
    let attempt = &archive(&active).schedule.as_ref().unwrap().attempts[0];
    let week = read(attempt, read_schedule, WEEK).unwrap();
    let mut expected = empty_week();
    expected["Monday"] = json!([{ "title": "Sky", "page": "sky",
        "image_url": "https://archive.example.com/a.jpg", "time": "10:00" },
        { "title": "New", "page": "", "image_url": "", "time": "" }]);
    assert_eq!(week, expected);
    let empty = read(attempt, read_schedule, r#"{"week":[]}"#).unwrap();
    assert_eq!(empty, empty_week());
}

#[test]
fn images_on_private_hosts_are_left_out() {
    let active = active();
    let attempt = &archive(&active).schedule.as_ref().unwrap().attempts[0];
    for image in ["https://192.168.1.1/a.jpg", "https://[::1]/a.jpg"] {
        let week = read(attempt, read_schedule, &WEEK.replace("/a.jpg", image)).unwrap();
        assert_eq!(week["Monday"][0]["image_url"], "");
    }
}

fn two_archives() -> Active {
    let mut second = fixture()["providers"][0].clone();
    second["id"] = "second".into();
    second["archive"]["pagePrefix"] = json!(null);
    Active::parse(&changed("/providers/1", second)).unwrap()
}

#[test]
fn pages_resolve_to_the_longest_prefix_then_the_empty_one() {
    let active = two_archives();
    let resolve = |page| {
        let found = active.resolve(page).ok();
        found.map(|(provider, slug)| (provider.config.id.as_str(), slug))
    };
    assert_eq!(resolve("sky"), Some(("archive", "sky")));
    assert_eq!(resolve("second--sky"), Some(("second", "sky")));
    let hash = format!("torrent-{}", "a".repeat(40));
    for page in ["", "../sky", "Sky", "anilist-42", hash.as_str()] {
        assert_eq!(resolve(page), None, "{page}");
    }
    assert!(resolve("torrent-girl").is_some());
}

#[test]
fn title_pages_never_belong_to_an_archive() {
    let active = two_archives();
    assert!(active.resolve("imdb-tt0063350-s1").is_err());
    assert!(active.resolve("imdb-top").is_ok());
}

#[test]
fn listed_pages_carry_the_prefix_of_the_provider_that_owns_them() {
    let active = two_archives();
    let mut shows = json!([{ "page": "sky" }, { "page": "second--sky" }, { "page": "" }]);
    active.add_prefix(&active.providers[0], &mut shows);
    assert_eq!(shows, json!([{ "page": "sky" }, { "page": "" }]));
    active.add_prefix(&active.providers[1], &mut shows);
    assert_eq!(shows, json!([{ "page": "second--sky" }, { "page": "" }]));
}

fn completed(details: &Value, metadata: Option<Value>) -> Value {
    let query = ShowQuery::new("second--sky-sea", "UTC", MetadataRequest::Skip);
    let slug = "sky-sea";
    let request = ShowRequest { slug, query };
    complete_show(json!({ "episode": {} }), &request, details, metadata)
}

fn metadata() -> Value {
    json!({ "id": 73, "idMal": 19, "title": { "english": "English" },
        "description": "<i></i>", "coverImage": { "large": "https://example.com/c.jpg" },
        "seasonYear": 2026, "relations": { "edges": [{ "relationType": "PREQUEL",
            "node": { "type": "ANIME", "format": "TV" } }] } })
}

#[test]
fn metadata_overrides_the_archive_but_keeps_its_identity() {
    let details = json!({ "title": "Archive", "synopsis": "Archive synopsis", "imageUrl": "" });
    let show = completed(&details, Some(metadata()));
    assert_eq!(show["title"], "English");
    assert_eq!(show["archive_title"], "Archive");
    assert_eq!(show["synopsis"], "Archive synopsis");
    assert_eq!(show["image_url"], "https://example.com/c.jpg");
    assert_eq!(show["metadata_id"], 73);
    assert_eq!((&show["mal_id"], &show["year"]), (&json!(19), &json!(2026)));
    assert_eq!(show["has_series_prequel"], true);
    assert_eq!(show["slug"], "second--sky-sea");
    assert_eq!(completed(&json!({}), None)["title"], "sky sea");
}

#[test]
fn known_anilist_ids_are_validated_and_never_match_by_title() {
    let request = MetadataRequest::new;
    assert_eq!(request(true, Some(42)), Ok(MetadataRequest::Id(42)));
    assert_eq!(request(true, None), Ok(MetadataRequest::Title));
    assert_eq!(request(false, Some(42)), Ok(MetadataRequest::Skip));
    assert!(request(true, Some(0)).is_err());
}
