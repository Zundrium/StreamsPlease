use std::{collections::HashSet, sync::LazyLock, time::Duration};

use regex::Regex;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use super::{
    http::{
        check_status, read_bounded_body, ProviderFailure, ProviderHttp, ProviderPolicy,
        ProviderResponse, NETWORK_COOLDOWN,
    },
    validate_catalog_query, CatalogState,
};
use crate::seeding::normalize_info_hash;

const CATEGORY: &str = "1_2";
const FEED: (&str, &str) = ("page", "rss");
const BY_SEEDERS: (&str, &str) = ("s", "seeders");
const HTML_DOCTYPE: &[u8] = b"<!doctype html";
const MAX_RESULTS: usize = 75;
const MAX_TORRENT_BYTES: usize = 4 * 1024 * 1024;
const DOWNLOAD_ROOT: &str = "https://nyaa.si/download/";
static POLICY: ProviderPolicy = ProviderPolicy {
    label: "Nyaa.si",
    accept: "text/html, application/rss+xml, application/xml, text/xml",
    max_concurrent_requests: 1,
    request_interval: Duration::from_millis(750),
    cache_ttl: Duration::from_secs(300),
    cache_limit: 64,
    max_response_bytes: 512 * 1024,
    network_cooldown: Some(NETWORK_COOLDOWN),
    interpret: interpret_results,
};

pub(crate) fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(concat!(
            "StreamsPlease/",
            env!("CARGO_PKG_VERSION"),
            " (+local desktop client)"
        ))
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|error| error.to_string())
}

pub(super) fn client() -> Result<ProviderHttp, String> {
    Ok(ProviderHttp::new(http_client()?, &POLICY))
}

pub(crate) fn torrent_id(link: &str) -> Option<u32> {
    let id = link.strip_prefix(DOWNLOAD_ROOT)?.strip_suffix(".torrent")?;
    if id.starts_with('0') || !id.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    id.parse().ok()
}

pub(crate) async fn download_torrent(http: &reqwest::Client, id: u32) -> Result<Vec<u8>, String> {
    if id == 0 {
        return Err("Invalid Nyaa.si release ID.".into());
    }
    let response = http
        .get(format!("{DOWNLOAD_ROOT}{id}.torrent"))
        .timeout(Duration::from_secs(6))
        .header(
            "Accept",
            "application/x-bittorrent, application/octet-stream",
        )
        .send()
        .await
        .map_err(|_| "Could not reach Nyaa.si for the torrent file.".to_string())?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(format!(
            "Nyaa.si could not provide the torrent file ({}).",
            response.status()
        ));
    }
    read_bounded_body(response, MAX_TORRENT_BYTES, "Nyaa.si torrent").await
}

fn search_url(query: &str, (view, value): (&str, &str)) -> Result<Url, String> {
    validate_catalog_query(query)?;
    if query.len() > 160 || query.chars().any(char::is_control) {
        return Err("Invalid Nyaa.si search.".into());
    }
    let mut url = Url::parse("https://nyaa.si/").map_err(|error| error.to_string())?;
    url.query_pairs_mut()
        .append_pair(view, value)
        .append_pair("c", CATEGORY)
        .append_pair("q", query.trim());
    if (view, value) == BY_SEEDERS {
        url.query_pairs_mut().append_pair("o", "desc");
    }
    Ok(url)
}

#[derive(Deserialize)]
enum Feed {
    #[serde(rename = "rss")]
    Rss { channel: Channel },
}

#[derive(Deserialize)]
struct Channel {
    #[serde(default)]
    item: Vec<Item>,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Item {
    title: String,
    link: String,
    category_id: String,
    pub_date: String,
    info_hash: String,
    seeders: String,
    trusted: String,
    remake: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Release {
    title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    torrent_id: Option<u32>,
    info_hash: String,
    published_at: String,
    seeders: u32,
    trusted: bool,
    remake: bool,
}

static ROW: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r#"(?s)^(\w+)">.*?href="/\?c=(\d_\d)".*?<a href="/view/(\d+)" title="([^"]*)">"#,
        r#".*?magnet:\?xt=urn:btih:(\w+).*?data-timestamp="\d+">(\d{4}-\d\d-\d\d) (\d\d:\d\d)</td>"#,
        r#"\s*<td class="text-center">(\d+)</td>"#
    ))
    .expect("valid listing pattern")
});

fn parse_listing(body: &[u8]) -> Result<Vec<Release>, String> {
    let html = std::str::from_utf8(body).map_err(|_| "Nyaa.si returned invalid text.")?;
    let Some((_, table)) = html.split_once("<tbody>") else {
        return if html.contains("No results found") {
            Ok(Vec::new())
        } else {
            Err("Nyaa.si did not return a release list.".into())
        };
    };
    let items: Vec<Item> = table
        .split("<tr class=\"")
        .skip(1)
        .filter_map(|row| {
            let (_, [kind, category, id, title, hash, day, time, seeders]) =
                ROW.captures(row)?.extract();
            let flag = |class| if kind == class { "Yes" } else { "No" }.to_string();
            Some(Item {
                title: quick_xml::escape::unescape(title).ok()?.into_owned(),
                link: format!("{DOWNLOAD_ROOT}{id}.torrent"),
                category_id: category.into(),
                pub_date: format!("{day}T{time}Z"),
                info_hash: hash.into(),
                seeders: seeders.into(),
                trusted: flag("success"),
                remake: flag("danger"),
            })
        })
        .collect();
    if items.is_empty() {
        return Err("Nyaa.si returned an unreadable release list.".into());
    }
    Ok(valid_releases(items))
}

fn parse_feed(body: &[u8]) -> Result<Vec<Release>, String> {
    let xml = std::str::from_utf8(body).map_err(|_| "Nyaa.si returned invalid text.")?;
    if xml.contains("<!DOCTYPE") {
        return Err("Nyaa.si did not return an RSS feed.".into());
    }
    let Feed::Rss { channel } = quick_xml::de::from_str(xml)
        .map_err(|_| "Nyaa.si returned an invalid RSS feed. Try again later.")?;
    Ok(valid_releases(channel.item))
}

fn valid_releases(items: Vec<Item>) -> Vec<Release> {
    let mut seen = HashSet::new();
    let mut releases = Vec::new();
    for item in items.into_iter().take(MAX_RESULTS) {
        let title = item.title.trim();
        if item.category_id != CATEGORY
            || title.is_empty()
            || title.len() > 768
            || title.chars().any(char::is_control)
            || item.pub_date.len() > 64
            || item.pub_date.chars().any(char::is_control)
        {
            continue;
        }
        let Some(info_hash) = normalize_info_hash(&item.info_hash) else {
            continue;
        };
        let Ok(seeders) = item.seeders.parse() else {
            continue;
        };
        if !seen.insert(info_hash.clone()) {
            continue;
        }
        releases.push(Release {
            title: title.into(),
            torrent_id: torrent_id(&item.link),
            info_hash,
            published_at: item.pub_date,
            seeders,
            trusted: item.trusted == "Yes",
            remake: item.remake == "Yes",
        });
    }
    releases
}

fn interpret_results(
    policy: &ProviderPolicy,
    response: &ProviderResponse,
) -> Result<Value, ProviderFailure> {
    check_status(policy, response)?;
    let listing = response
        .body
        .trim_ascii_start()
        .get(..HTML_DOCTYPE.len())
        .is_some_and(|start| start.eq_ignore_ascii_case(HTML_DOCTYPE));
    let releases = if listing {
        parse_listing(&response.body)
    } else {
        parse_feed(&response.body)
    }
    .map_err(ProviderFailure::new)?;
    serde_json::to_value(releases).map_err(|error| ProviderFailure::new(error.to_string()))
}

#[tauri::command]
pub async fn nyaa_search(state: State<'_, CatalogState>, query: String) -> Result<Value, String> {
    // Only the web listing can sort by seeders; the RSS feed ignores the option.
    match state.nyaa.get_json(search_url(&query, BY_SEEDERS)?).await {
        Ok(releases) => Ok(releases),
        Err(reason) => state
            .nyaa
            .get_json(search_url(&query, FEED)?)
            .await
            .map_err(|_| reason),
    }
}

#[cfg(test)]
mod tests {
    use super::{parse_feed, parse_listing, search_url, torrent_id, BY_SEEDERS, FEED};

    #[test]
    fn reads_the_seeder_sorted_listing() {
        let hash = "ab".repeat(20);
        let row = |class: &str, id: u32, hash: &str, seeders: u32| {
            format!(
                r##"<tr class="{class}"><td><a href="/?c=1_2" title="Anime"></a></td>
                <td colspan="2"><a href="/view/{id}#comments" class="comments" title="1 comment">1</a>
                <a href="/view/{id}" title="[Group] Sky &amp; Sea&#39;s - 01 (1080p)">x</a></td>
                <td><a href="/download/{id}.torrent"></a><a href="magnet:?xt=urn:btih:{hash}&amp;dn=x"></a></td>
                <td class="text-center">1.4 GiB</td>
                <td class="text-center" data-timestamp="1774018847">2026-03-20 15:00</td>

                <td class="text-center">{seeders}</td><td class="text-center">2</td></tr>"##
            )
        };
        let html = format!(
            "<!DOCTYPE html><tbody>{}{}</tbody>",
            row("success", 12, &hash, 574),
            row("danger", 13, &"c".repeat(40), 9)
        );
        let releases = parse_listing(html.as_bytes()).unwrap();
        assert_eq!(releases.len(), 2);
        assert_eq!(releases[0].title, "[Group] Sky & Sea's - 01 (1080p)");
        assert_eq!(releases[0].torrent_id, Some(12));
        assert_eq!(releases[0].info_hash, hash);
        assert_eq!(releases[0].published_at, "2026-03-20T15:00Z");
        assert_eq!(releases[0].seeders, 574);
        assert!(releases[0].trusted && !releases[0].remake);
        assert!(releases[1].remake);
        assert!(parse_listing(b"<h3>No results found</h3>")
            .unwrap()
            .is_empty());
        assert!(parse_listing(b"<html>blocked</html>").is_err());
        assert!(parse_listing(b"<tbody><tr class=\"new\"></tr></tbody>").is_err());
    }

    #[test]
    fn only_uses_positive_release_ids_from_canonical_download_links() {
        let link = "https://nyaa.si/download/1234.torrent";
        assert_eq!(torrent_id(link), Some(1234));
        for invalid in [
            "http://nyaa.si/download/1.torrent",
            "https://nyaa.si@localhost/download/1.torrent",
            "https://nyaa.si/download/../1.torrent",
            "https://nyaa.si/download/01.torrent",
            "https://nyaa.si/download/0.torrent",
            "https://nyaa.si/download/+1.torrent",
            "https://nyaa.si/download/1.torrent?redirect=x",
            "https://nyaa.si/download/4294967296.torrent",
        ] {
            assert_eq!(torrent_id(invalid), None);
        }
    }

    #[test]
    fn restricts_search_to_the_anime_feed_and_encodes_input() {
        let url = search_url("Two & Four?c=6_5#", FEED).unwrap();
        assert_eq!(
            url.as_str(),
            "https://nyaa.si/?page=rss&c=1_2&q=Two+%26+Four%3Fc%3D6_5%23"
        );
        let sorted = search_url("Fool Night", BY_SEEDERS).unwrap();
        assert_eq!(
            sorted.as_str(),
            "https://nyaa.si/?s=seeders&c=1_2&q=Fool+Night&o=desc"
        );
        for bad in ["", "a", "foo\nbar", "title\u{0}", &"a".repeat(161)] {
            assert!(search_url(bad, FEED).is_err());
        }
    }

    #[test]
    fn parses_only_unique_valid_releases_and_discards_external_links() {
        let hash = "ABCDEF0123456789ABCDEF0123456789ABCDEF01";
        let item = format!(
            r#"<item>
            <title>[Group] Sky &amp; Sea - 01 (1080p)</title>
            <link>http://127.0.0.1:8080/</link>
            <nyaa:categoryId>1_2</nyaa:categoryId>
            <nyaa:infoHash>{hash}</nyaa:infoHash>
            <nyaa:trusted>Yes</nyaa:trusted><nyaa:seeders>42</nyaa:seeders>
            <pubDate>Fri, 27 Nov 2026 18:57:57 -0000</pubDate>
            <description><![CDATA[<a>extra</a>]]></description>
        </item>"#
        );
        let other = item.replace(hash, &"1".repeat(40));
        let xml = format!(
            r#"<rss xmlns:nyaa="https://nyaa.si/xmlns/nyaa"><channel>{item}{item}{}{}{}</channel></rss>"#,
            other.replace("1_2", "1_4"),
            other.replace(">42<", ">-1<"),
            item.replace(hash, "ab&amp;tr=http")
        );
        let releases = parse_feed(xml.as_bytes()).unwrap();
        assert_eq!(releases.len(), 1);
        assert_eq!(releases[0].title, "[Group] Sky & Sea - 01 (1080p)");
        assert_eq!(releases[0].torrent_id, None);
        let xml = xml.replace(
            "http://127.0.0.1:8080/",
            "https://nyaa.si/download/1234.torrent",
        );
        assert_eq!(
            parse_feed(xml.as_bytes()).unwrap()[0].torrent_id,
            Some(1234)
        );
        assert_eq!(releases[0].info_hash, hash.to_ascii_lowercase());
        assert_eq!(releases[0].seeders, 42);
        assert!(releases[0].trusted && !releases[0].remake);
    }

    #[test]
    fn empty_feeds_are_valid_but_invalid_documents_are_errors() {
        assert!(parse_feed(b"<rss><channel/></rss>").unwrap().is_empty());
        for body in [
            "<html>blocked</html>",
            "<html><channel/><rss/></html>",
            "<rss-not-a-feed><channel/></rss-not-a-feed>",
            "<rss><channel>",
            "<!DOCTYPE rss><rss><channel/></rss>",
        ] {
            assert!(parse_feed(body.as_bytes()).is_err());
        }
    }
}
