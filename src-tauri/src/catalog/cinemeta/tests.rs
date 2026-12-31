use serde_json::{json, Value};

use super::{
    combine, media::unix_time, read_list, read_titles, search_url, valid_imdb_id, Kind,
    PopularRequest,
};

const NOW: i64 = 1_800_000_000;

fn series() -> Value {
    json!({ "meta": {
        "id": "tt0000042", "type": "series", "name": "Example &amp; Co", "releaseInfo": "2019–2027",
        "released": "2019-01-05T00:00:00.000Z", "runtime": "49 min", "imdbRating": "8.4",
        "poster": "https://images.example.com/poster/small/tt0000042/img", "genres": ["Drama"],
        "trailerStreams": [{ "title": "Example", "ytId": "eRsGyueVLvQ" }],
        "videos": [
            { "season": 0, "episode": 1, "released": "2018-01-01T00:00:00.000Z" },
            { "season": 1, "episode": 2, "released": "2019-01-12T00:00:00.000Z" },
            { "season": 1, "number": 1, "released": "2019-01-05T00:00:00.000Z" },
            { "season": 2, "episode": 1, "released": "2027-01-10T00:00:00.000Z" },
            { "season": 2, "episode": 2, "released": "2027-01-20T00:00:00.000Z" }
        ]
    }})
}

fn film(id: &str) -> Value {
    json!({
        "id": id, "type": "movie", "name": "Example Film", "releaseInfo": "1968",
        "released": "1968-10-04T00:00:00.000Z", "imdbRating": ""
    })
}

fn titles(payload: Value, kind: Kind, id: &str) -> Vec<Value> {
    let titles = read_titles(payload, kind, id, NOW).unwrap();
    let json = |title| serde_json::to_value(title).unwrap();
    titles.into_iter().map(json).collect()
}

#[test]
fn every_season_is_its_own_title_without_specials() {
    let seasons = titles(series(), Kind::Series, "tt0000042");
    let pages: Vec<_> = seasons.iter().map(|season| &season["page"]).collect();
    assert_eq!(pages, ["imdb-tt0000042-s1", "imdb-tt0000042-s2"]);
    let first = &seasons[0];
    assert_eq!(first["title"]["english"], "Example & Co Season 1");
    assert_eq!(first["title"]["romaji"], "Example & Co S01");
    assert_eq!(first["episodes"], 2);
    assert_eq!(first["status"], "FINISHED");
    assert_eq!(first["seasonYear"], 2019);
    assert_eq!(first["endDate"]["day"], 12);
    assert_eq!(first["averageScore"], 84);
}

#[test]
fn a_running_season_reports_its_next_episode_and_no_year() {
    let season = &titles(series(), Kind::Series, "tt0000042")[1];
    assert_eq!(season["status"], "RELEASING");
    assert_eq!(season["nextAiringEpisode"]["episode"], 2);
    let airing = unix_time("2027-01-20T00:00:00.000Z").unwrap();
    assert_eq!(season["nextAiringEpisode"]["airingAt"], airing);
    assert!(season.get("seasonYear").is_none());
    assert!(season.get("endDate").is_none());
}

#[test]
fn a_film_is_one_episode_and_keeps_its_year_for_release_names() {
    let payload = json!({ "meta": film("tt0063350") });
    let film = &titles(payload, Kind::Movie, "tt0063350")[0];
    assert_eq!(film["page"], "imdb-tt0063350");
    assert_eq!(film["title"]["romaji"], "Example Film 1968");
    assert_eq!(
        (&film["episodes"], &film["format"]),
        (&json!(1), &json!("MOVIE"))
    );
    assert_eq!(film["status"], "FINISHED");
    assert!(film.get("averageScore").is_none());
}

#[test]
fn details_must_match_the_requested_title() {
    let other = json!({ "meta": film("tt0063350") });
    for payload in [other, json!({}), json!({ "meta": null })] {
        assert!(read_titles(payload, Kind::Movie, "tt0000001", NOW).is_err());
    }
}

#[test]
fn lists_skip_broken_rows_and_survive_one_failed_kind() {
    let rows = json!({ "metas": [film("tt0063350"), film("bad"), { "id": 4 }] });
    let movies = read_list(rows, Kind::Movie, 25);
    let (items, warnings) = movies.as_ref().unwrap();
    assert_eq!((items.len(), warnings.len()), (1, 1));
    let (items, warnings) = combine(movies, Err("offline".into())).unwrap();
    assert_eq!((items.len(), warnings.len()), (1, 2));
    assert!(combine(Err("offline".into()), Err("offline".into())).is_err());
    assert!(read_list(json!({}), Kind::Movie, 25).is_err());
}

#[test]
fn queries_cannot_leave_their_path_segment() {
    let url = search_url(Kind::Movie, "a/../b?c#d").unwrap();
    let expected = "/catalog/movie/top/search=a%2F..%2Fb%3Fc%23d.json";
    assert_eq!((url.path(), url.query()), (expected, None));
    for id in ["", "tt", "tt123", "tt00000000000", "0063350", "tt006335a"] {
        assert!(!valid_imdb_id(id), "{id}");
    }
}

#[test]
fn dates_become_unix_time() {
    assert_eq!(unix_time("1970-01-01T00:00:00.000Z"), Some(0));
    assert_eq!(unix_time("2027-01-15T08:00:00.000Z"), Some(NOW));
    assert_eq!(unix_time("2024-02-29"), Some(1_709_164_800));
    assert_eq!(unix_time("2023-02-29T00:00:00.000Z"), None);
}

fn popular_path(request: Value) -> Result<String, String> {
    let request: PopularRequest = serde_json::from_value(request).unwrap();
    Ok(request.url()?.path().to_owned())
}

#[test]
fn popular_titles_combine_a_known_genre_and_a_page() {
    let path = |request| popular_path(request).unwrap();
    let first = path(json!({ "series": false, "genre": null, "skip": 0 }));
    assert_eq!(first, "/catalog/movie/top.json");
    let next = path(json!({ "series": true, "genre": "Game-Show", "skip": 50 }));
    assert_eq!(next, "/catalog/series/top/genre=Game-Show&skip=50.json");
}

#[test]
fn unknown_genres_and_pages_are_refused() {
    for (genre, skip) in [
        ("Game-Show", 0),
        ("../meta", 0),
        ("Drama", 7),
        ("Drama", 1_050),
    ] {
        let request = json!({ "series": false, "genre": genre, "skip": skip });
        assert!(popular_path(request).is_err(), "{genre} {skip}");
    }
}
