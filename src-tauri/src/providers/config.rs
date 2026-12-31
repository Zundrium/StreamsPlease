use std::collections::BTreeMap;

use regex::Regex;
use serde::Deserialize;

use crate::catalog::CatalogCategory;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Document {
    #[serde(rename = "format")]
    _format: String,
    #[serde(rename = "version")]
    _version: u64,
    pub name: String,
    pub providers: Vec<ProviderConfig>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ProviderConfig {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub category: CatalogCategory,
    #[serde(default = "enabled")]
    pub enabled: bool,
    pub hosts: Vec<String>,
    #[serde(default)]
    pub limits: Limits,
    #[serde(default)]
    pub trackers: Vec<String>,
    pub search: Option<Operation>,
    pub torrent_file: Option<TorrentFile>,
    pub release_page: Option<String>,
    pub archive: Option<Archive>,
}

fn enabled() -> bool {
    true
}

#[derive(Debug, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Limits {
    pub interval_ms: u64,
    pub concurrency: usize,
    pub cache_seconds: u64,
    pub cooldown_seconds: u64,
    pub timeout_seconds: u64,
    pub max_bytes: usize,
    pub max_results: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            interval_ms: 750,
            concurrency: 1,
            cache_seconds: 300,
            cooldown_seconds: 30,
            timeout_seconds: 10,
            max_bytes: 1024 * 1024,
            max_results: 75,
        }
    }
}

impl Limits {
    pub(super) fn clamped(&self) -> Self {
        Self {
            interval_ms: self.interval_ms.clamp(100, 60_000),
            concurrency: self.concurrency.clamp(1, 4),
            cache_seconds: self.cache_seconds.min(86_400),
            cooldown_seconds: self.cooldown_seconds.min(300),
            timeout_seconds: self.timeout_seconds.clamp(2, 30),
            max_bytes: self.max_bytes.clamp(1024, 8 * 1024 * 1024),
            max_results: self.max_results.clamp(1, 200),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct TorrentFile {
    pub url: String,
    pub id_pattern: Pattern,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Archive {
    pub page_prefix: Option<String>,
    pub index: Operation,
    pub show: Operation,
    pub releases: Operation,
    pub schedule: Option<Operation>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Operation {
    pub attempts: Vec<Attempt>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Attempt {
    pub url: String,
    #[serde(default)]
    pub query: Vec<(String, String)>,
    #[serde(default)]
    pub headers: BTreeMap<HeaderField, String>,
    pub parse: Parse,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd)]
pub(super) enum HeaderField {
    Accept,
    #[serde(rename = "Accept-Language")]
    AcceptLanguage,
    Referer,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(super) enum ParseType {
    Json,
    Xml,
    Html,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Parse {
    #[serde(rename = "type")]
    pub kind: ParseType,
    #[serde(default)]
    pub items: String,
    pub fields: BTreeMap<String, Field>,
    #[serde(default, rename = "where")]
    pub conditions: Vec<Condition>,
    pub empty_when: Option<EmptyWhen>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub(super) struct Field {
    pub path: String,
    pub attr: Option<String>,
    pub key: Option<usize>,
    pub regex: Option<Pattern>,
    pub map: Option<BTreeMap<String, String>>,
    pub format: Option<Format>,
    pub default: Option<String>,
    pub required: bool,
    pub items: Option<String>,
    pub fields: BTreeMap<String, Field>,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Format {
    Utc,
    Unix,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Condition {
    pub field: String,
    pub equals: Option<String>,
    pub matches: Option<Pattern>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct EmptyWhen {
    pub path: String,
    pub matches: Option<Pattern>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(from = "String")]
pub(super) struct Pattern {
    pub text: String,
    pub whole: bool,
    pub regex: Option<Regex>,
}

impl From<String> for Pattern {
    fn from(text: String) -> Self {
        Self {
            text,
            whole: false,
            regex: None,
        }
    }
}
