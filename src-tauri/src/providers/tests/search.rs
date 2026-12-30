use serde_json::{json, Value};

use super::{super::search::read_releases, active, magnet, read, search_attempts, HASH};

fn row(class: &str, category: &str, id: &str, seeders: &str) -> String {
    format!(
        r#"<tr class="{class}" data-category="{category}">
            <td><a class="title" href="/view/{id}" title="Sky &amp; Sea - 01">x</a></td>
            <td><a href="{}"></a></td>
            <td class="date"> 2026-03-20 15:00 </td><td>{seeders}</td></tr>"#,
        magnet().replace('&', "&amp;")
    )
}

fn listing(rows: &str) -> Result<Value, String> {
    let active = active();
    let attempt = &search_attempts(&active).attempts[0];
    let page = format!("<!doctype html><table><tbody>{rows}</tbody></table>");
    read(attempt, read_releases, &page)
}

fn feed(body: &str) -> Result<Value, String> {
    let active = active();
    read(&search_attempts(&active).attempts[1], read_releases, body)
}

fn item(category: &str, hash: &str) -> String {
    format!(
        r#"<item><title>Sky &amp; Sea - 02</title>
        <link>https://index.example.com/download/7.torrent</link>
        <x:category id="{category}"/><x:hash>{hash}</x:hash>
        <x:seeders>42</x:seeders><x:remake>Yes</x:remake>
        <pubDate>Fri, 27 Nov 2026 18:57:57 -0000</pubDate></item>"#
    )
}

#[test]
fn reads_and_deduplicates_an_html_listing() {
    let rows = row("good", "1_2", "12", "574") + &row("bad", "1_2", "13", "9");
    let expected = json!([{
        "title": "Sky & Sea - 01",
        "torrentId": "12",
        "infoHash": HASH,
        "publishedAt": "2026-03-20T15:00Z",
        "seeders": 574,
        "trusted": true,
        "remake": false
    }]);
    assert_eq!(listing(&rows).unwrap(), expected);
}

#[test]
fn where_filters_rows_without_reporting_a_changed_page() {
    let other = row("good", "6_5", "12", "1");
    assert_eq!(listing(&other).unwrap(), json!([]));
    let invalid = row("good", "1_2", "12", "-1");
    assert_eq!(listing(&invalid).unwrap(), json!([]));
}

#[test]
fn an_empty_page_differs_from_an_unreadable_page() {
    let empty = "</tbody></table><h3>No results found</h3>";
    assert_eq!(listing(empty).unwrap(), json!([]));
    assert!(listing("").unwrap_err().contains("does not recognise"));
    let error = listing("<tr class=\"good\"><td></td></tr>").unwrap_err();
    assert!(error.contains("cannot read"), "{error}");
}

#[test]
fn reads_an_xml_feed_with_attributes_and_namespaces() {
    let items = [item("1_2", HASH), item("9_9", &"1".repeat(40))].concat();
    let body = format!("<rss><channel>{items}</channel></rss>");
    let releases = feed(&body).unwrap();
    assert_eq!(releases.as_array().unwrap().len(), 1);
    assert_eq!(releases[0]["title"], "Sky & Sea - 02");
    assert_eq!(releases[0]["torrentId"], "7");
    assert_eq!(releases[0]["remake"], true);
    assert_eq!(releases[0]["trusted"], false);
}

#[test]
fn refuses_broken_foreign_and_deep_xml() {
    assert_eq!(feed("<rss><channel/></rss>").unwrap(), json!([]));
    let deep = "<a>".repeat(40) + &"</a>".repeat(40);
    for body in [
        "<html>blocked</html>",
        "<html><channel/><rss/></html>",
        "<rss><channel>",
        "<!DOCTYPE rss><rss><channel/></rss>",
        deep.as_str(),
    ] {
        assert!(feed(body).is_err(), "{body}");
    }
}

#[test]
fn drops_release_ids_outside_the_configured_pattern() {
    let mut releases = json!([{ "torrentId": "0" }, { "torrentId": "5" }]);
    active().providers[1].drop_invalid_ids(&mut releases);
    assert_eq!(releases, json!([{}, { "torrentId": "5" }]));
}
