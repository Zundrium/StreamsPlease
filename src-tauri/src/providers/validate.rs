use std::collections::HashSet;

use reqwest::header::HeaderValue;
use serde_json::Value;

use super::{
    config::{
        Archive, Attempt, Document, Field, HeaderField, Operation, Parse, ParseType, ProviderConfig,
    },
    extract::{check_path, PathUse, MAX_KEYS},
    patterns::compile_patterns,
    template::{check_placeholders, check_template},
};
use crate::{
    catalog::valid_text,
    torrent::link::network::{is_public_host, is_public_tracker},
};

pub(super) const MAX_DOCUMENT_BYTES: usize = 256 * 1024;
pub(super) const SEARCH: &[&str] = &[
    "title",
    "infoHash",
    "magnet",
    "torrentId",
    "publishedAt",
    "seeders",
    "trusted",
    "remake",
];
const INDEX: &[&str] = &["title", "slug"];
const SHOW: &[&str] = &["showId", "title", "synopsis", "imageUrl"];
const RELEASES: &[&str] = &[
    "kind",
    "name",
    "episode",
    "show",
    "time",
    "releaseDate",
    "downloads",
];
const DOWNLOADS: &[&str] = &["quality", "magnet", "torrent"];
const SCHEDULE: &[&str] = &["day", "title", "slug", "imageUrl", "time"];
const NEEDED: &[&str] = &[
    "kind",
    "episode",
    "show",
    "time",
    "releaseDate",
    "downloads",
];
const RELEASE_NAMES: Names = (&["slug", "showId", "timezone"], RELEASES);
const SCHEDULE_NAMES: Names = (&["timezone"], SCHEDULE);
const FORMAT: &str = "streamsplease-providers";

type Check = Result<(), String>;
type Names = (&'static [&'static str], &'static [&'static str]);

fn ensure(valid: bool, path: &str, problem: &str) -> Check {
    if valid {
        Ok(())
    } else {
        Err(format!("{path}: {problem}."))
    }
}

fn at(path: &str) -> impl Fn(String) -> String + '_ {
    move |problem| format!("{path}: {problem}.")
}

pub(super) fn parse_document(bytes: &[u8]) -> Result<Document, String> {
    if bytes.len() > MAX_DOCUMENT_BYTES {
        return Err("The provider configuration is larger than 256 KB.".into());
    }
    let value: Value = serde_json::from_slice(bytes)
        .map_err(|_| "The provider configuration is not valid JSON.".to_string())?;
    let document = check_version(&value).and_then(|()| read_document(value));
    document.map_err(|problem| {
        let problem: String = problem.chars().take(300).collect();
        format!("The provider configuration is invalid. {problem}")
    })
}

fn check_version(value: &Value) -> Check {
    let format = value.get("format").and_then(Value::as_str) == Some(FORMAT);
    ensure(format, "format", &format!("must be \"{FORMAT}\""))?;
    let version = value.get("version").and_then(Value::as_u64) == Some(1);
    ensure(version, "version", "this app supports version 1")
}

fn read_document(value: Value) -> Result<Document, String> {
    let mut document: Document = serde_path_to_error::deserialize(value)
        .map_err(|error| format!("{}: {}.", error.path(), error.inner()))?;
    check_text(&document.name, "name", 80)?;
    let count = (1..=16).contains(&document.providers.len());
    ensure(count, "providers", "must hold 1 to 16 providers")?;
    for (index, provider) in document.providers.iter().enumerate() {
        check_provider(provider, &format!("providers[{index}]"))?;
    }
    check_unique(&document.providers)?;
    compile_patterns(&mut document)?;
    Ok(document)
}

pub(super) fn check_text(value: &str, path: &str, max: usize) -> Check {
    let valid = !value.trim().is_empty() && valid_text(value, max);
    ensure(
        valid,
        path,
        &format!("must be 1 to {max} bytes of plain text"),
    )
}

fn check_unique(providers: &[ProviderConfig]) -> Check {
    let (mut ids, mut prefixes) = (HashSet::new(), HashSet::new());
    for (index, provider) in providers.iter().enumerate() {
        let path = format!("providers[{index}]");
        let unique = ids.insert(&provider.id);
        ensure(unique, &format!("{path}.id"), "is already used")?;
        if let Some(prefix) = provider.page_prefix() {
            let unique = prefixes.insert(prefix);
            let path = format!("{path}.archive.pagePrefix");
            ensure(unique, &path, "is already used by another archive")?;
        }
    }
    Ok(())
}

impl ProviderConfig {
    pub(super) fn page_prefix(&self) -> Option<String> {
        let archive = self.archive.as_ref()?;
        let prefix = archive.page_prefix.clone();
        Some(prefix.unwrap_or_else(|| format!("{}--", self.id)))
    }
}

pub(crate) fn is_slug(value: &str, max: usize) -> bool {
    (1..=max).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

fn check_provider(provider: &ProviderConfig, path: &str) -> Check {
    check_identity(provider, path)?;
    check_hosts(&provider.hosts, &format!("{path}.hosts"))?;
    check_trackers(&provider.trackers, &format!("{path}.trackers"))?;
    let useful = provider.search.is_some() || provider.archive.is_some();
    ensure(useful, path, "needs search or archive")?;
    check_torrent_file(provider, path)?;
    if let Some(search) = &provider.search {
        check_search(provider, search, &format!("{path}.search"))?;
    }
    let archive = provider.archive.as_ref();
    archive.map_or(Ok(()), |archive| check_archive(provider, archive, path))
}

fn check_identity(provider: &ProviderConfig, path: &str) -> Check {
    let id = is_slug(&provider.id, 32);
    ensure(id, &format!("{path}.id"), "must match [a-z0-9-]{1,32}")?;
    check_text(&provider.label, &format!("{path}.label"), 64)?;
    let description = valid_text(&provider.description, 300);
    ensure(description, &format!("{path}.description"), "is too long")
}

fn check_hosts(hosts: &[String], path: &str) -> Check {
    let count = (1..=16).contains(&hosts.len());
    ensure(count, path, "must hold 1 to 16 hosts")?;
    for (index, host) in hosts.iter().enumerate() {
        let path = format!("{path}[{index}]");
        ensure(is_exact_host(host), &path, "is not an exact public host")?;
    }
    Ok(())
}

fn check_trackers(trackers: &[String], path: &str) -> Check {
    ensure(trackers.len() <= 16, path, "holds more than 16 trackers")?;
    for (index, tracker) in trackers.iter().enumerate() {
        let path = format!("{path}[{index}]");
        ensure(is_public_tracker(tracker), &path, "is not a public tracker")?;
    }
    Ok(())
}

fn is_exact_host(host: &str) -> bool {
    let url = reqwest::Url::parse(&format!("https://{host}/"));
    url.is_ok_and(|url| url.host_str() == Some(host)) && is_public_host(host)
}

fn check_torrent_file(provider: &ProviderConfig, path: &str) -> Check {
    if let Some(file) = &provider.torrent_file {
        check_id_template(provider, &file.url, &format!("{path}.torrentFile.url"))?;
    }
    let Some(page) = &provider.release_page else {
        return Ok(());
    };
    let path = format!("{path}.releasePage");
    ensure(provider.torrent_file.is_some(), &path, "needs torrentFile")?;
    check_id_template(provider, page, &path)
}

fn check_id_template(provider: &ProviderConfig, template: &str, path: &str) -> Check {
    check_template(template, &["id"], &provider.hosts).map_err(at(path))?;
    let single = template.matches("{id}").count() == 1;
    ensure(single, path, "must contain {id} once")
}

fn check_search(provider: &ProviderConfig, search: &Operation, path: &str) -> Check {
    check_operation(provider, search, path, (&["query"], SEARCH))?;
    check_needed(search, path, &["title", "publishedAt", "seeders"])?;
    for (index, attempt) in search.attempts.iter().enumerate() {
        let fields = &attempt.parse.fields;
        let path = format!("{path}.attempts[{index}].parse.fields");
        let hash = fields.contains_key("infoHash") || fields.contains_key("magnet");
        ensure(hash, &path, "needs infoHash or magnet")?;
        let ids = provider.torrent_file.is_some() || !fields.contains_key("torrentId");
        ensure(ids, &format!("{path}.torrentId"), "needs torrentFile")?;
    }
    Ok(())
}

fn check_prefix(prefix: &str, path: &str) -> Check {
    let reserved = ["anilist-", "imdb-", "torrent-"];
    let reserved = reserved.iter().any(|start| prefix.starts_with(start));
    let valid = prefix.is_empty() || is_slug(prefix, 40) && !reserved;
    ensure(
        valid,
        &format!("{path}.pagePrefix"),
        "is reserved or invalid",
    )
}

fn check_archive(provider: &ProviderConfig, archive: &Archive, path: &str) -> Check {
    let path = format!("{path}.archive");
    check_prefix(&provider.page_prefix().unwrap_or_default(), &path)?;
    let check = |name: &str, operation: &Operation, names: Names, needed: &[&str]| {
        let path = format!("{path}.{name}");
        check_operation(provider, operation, &path, names)?;
        check_needed(operation, &path, needed)
    };
    check("index", &archive.index, (&[], INDEX), INDEX)?;
    check("show", &archive.show, (&["slug"], SHOW), archive.show_id())?;
    check("releases", &archive.releases, RELEASE_NAMES, NEEDED)?;
    let schedule = archive.schedule.iter();
    let mut checks = schedule.map(|item| check("schedule", item, SCHEDULE_NAMES, &SCHEDULE[..2]));
    checks.next().unwrap_or(Ok(()))
}

impl Archive {
    fn show_id(&self) -> &'static [&'static str] {
        let used = self.releases.attempts.iter().any(|attempt| {
            let mut texts = attempt.query.iter().map(|(_, value)| value);
            attempt.url.contains("{showId}") || texts.any(|text| text.contains("{showId}"))
        });
        if used {
            &["showId"]
        } else {
            &[]
        }
    }
}

fn check_needed(operation: &Operation, path: &str, needed: &[&str]) -> Check {
    for (index, attempt) in operation.attempts.iter().enumerate() {
        let path = format!("{path}.attempts[{index}].parse.fields");
        for name in needed {
            let found = attempt.parse.fields.contains_key(*name);
            ensure(found, &format!("{path}.{name}"), "is missing")?;
        }
    }
    Ok(())
}

fn check_operation(
    provider: &ProviderConfig,
    operation: &Operation,
    path: &str,
    names: Names,
) -> Check {
    let path = format!("{path}.attempts");
    let count = (1..=4).contains(&operation.attempts.len());
    ensure(count, &path, "must hold 1 to 4 attempts")?;
    for (index, attempt) in operation.attempts.iter().enumerate() {
        let path = format!("{path}[{index}]");
        check_attempt(provider, attempt, &path, names)?;
    }
    Ok(())
}

fn check_attempt(
    provider: &ProviderConfig,
    attempt: &Attempt,
    path: &str,
    (values, fields): Names,
) -> Check {
    check_request(provider, attempt, path, values)?;
    check_parse(&attempt.parse, &format!("{path}.parse"), fields)
}

fn check_request(
    provider: &ProviderConfig,
    attempt: &Attempt,
    path: &str,
    values: &[&str],
) -> Check {
    let url = format!("{path}.url");
    check_template(&attempt.url, values, &provider.hosts).map_err(at(&url))?;
    check_query(&attempt.query, &format!("{path}.query"), values)?;
    check_headers(provider, attempt, &format!("{path}.headers"))
}

fn check_query(query: &[(String, String)], path: &str, values: &[&str]) -> Check {
    ensure(query.len() <= 16, path, "holds more than 16 pairs")?;
    for (index, (name, value)) in query.iter().enumerate() {
        let path = format!("{path}[{index}]");
        check_text(name, &path, 128)?;
        ensure(valid_text(value, 1024), &path, "is too long")?;
        check_placeholders(value, values).map_err(at(&path))?;
    }
    Ok(())
}

fn check_headers(provider: &ProviderConfig, attempt: &Attempt, path: &str) -> Check {
    for (name, value) in &attempt.headers {
        let valid = value.len() <= 512 && HeaderValue::from_str(value).is_ok();
        ensure(valid, path, "holds an invalid value")?;
        if *name == HeaderField::Referer {
            let path = format!("{path}.Referer");
            check_template(value, &[], &provider.hosts).map_err(at(&path))?;
        }
    }
    Ok(())
}

fn check_parse(parse: &Parse, path: &str, names: &[&str]) -> Check {
    let items = format!("{path}.items");
    check_path(parse.kind, &parse.items, PathUse::Rows).map_err(at(&items))?;
    if let Some(empty) = &parse.empty_when {
        let path = format!("{path}.emptyWhen.path");
        check_path(parse.kind, &empty.path, PathUse::Value).map_err(at(&path))?;
    }
    check_conditions(parse, path)?;
    check_fields(parse, &format!("{path}.fields"), names)
}

fn check_fields(parse: &Parse, path: &str, names: &[&str]) -> Check {
    let filtered = |name: &str| parse.conditions.iter().any(|item| item.field == name);
    let count = parse.fields.len() <= 24;
    ensure(count, path, "holds more than 24 fields")?;
    for (name, field) in &parse.fields {
        let path = format!("{path}.{name}");
        let known = names.contains(&name.as_str()) || filtered(name);
        ensure(known, &path, "is not a field of this operation")?;
        check_field(parse, name, field, &path)?;
    }
    Ok(())
}

fn check_conditions(parse: &Parse, path: &str) -> Check {
    let count = parse.conditions.len() <= 8;
    ensure(count, &format!("{path}.where"), "holds more than 8 rules")?;
    for (index, rule) in parse.conditions.iter().enumerate() {
        let path = format!("{path}.where[{index}]");
        let known = parse.fields.contains_key(&rule.field) && rule.field != "downloads";
        ensure(known, &format!("{path}.field"), "is not in fields")?;
        let complete = rule.equals.is_some() != rule.matches.is_some();
        ensure(complete, &path, "needs either equals or matches")?;
    }
    Ok(())
}

fn check_field(parse: &Parse, name: &str, field: &Field, path: &str) -> Check {
    if name == "downloads" {
        return check_downloads(parse, field, path);
    }
    let plain = field.items.is_none() && field.fields.is_empty();
    ensure(plain, path, "cannot hold items or fields")?;
    check_source(parse, field, path)
}

fn check_downloads(parse: &Parse, field: &Field, path: &str) -> Check {
    let items = field.items.as_deref().unwrap_or_default();
    ensure(!items.is_empty(), &format!("{path}.items"), "is missing")?;
    check_path(parse.kind, items, PathUse::Rows).map_err(at(&format!("{path}.items")))?;
    let count = field.fields.len() <= DOWNLOADS.len();
    ensure(count, &format!("{path}.fields"), "has an unknown field")?;
    for name in DOWNLOADS {
        let path = format!("{path}.fields.{name}");
        let nested = field.fields.get(*name);
        let nested = nested.ok_or_else(|| format!("{path}: is missing."))?;
        check_field(parse, name, nested, &path)?;
    }
    Ok(())
}

fn check_source(parse: &Parse, field: &Field, path: &str) -> Check {
    check_path(parse.kind, &field.path, PathUse::Value).map_err(at(&format!("{path}.path")))?;
    let json = parse.kind == ParseType::Json;
    let attr = field.attr.is_none() || !json;
    ensure(attr, &format!("{path}.attr"), "is only for xml and html")?;
    let known = |key: usize| json && (1..=MAX_KEYS).contains(&key);
    let key = field.key.is_none_or(known);
    let problem = "must count json wildcards from 1";
    ensure(key, &format!("{path}.key"), problem)?;
    let map = field.map.as_ref().is_none_or(|map| map.len() <= 64);
    ensure(map, &format!("{path}.map"), "holds more than 64 values")
}
