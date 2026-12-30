use std::sync::LazyLock;

use regex::{Captures, Regex};
use reqwest::Url;

use crate::torrent::link::network::check_url;

pub(super) type Values<'a> = &'a [(&'static str, &'a str)];

const MAX_URL_BYTES: usize = 2048;
static PLACEHOLDER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\{([^{}]*)\}").expect("valid placeholder pattern"));

pub(super) fn percent_encode(value: &str) -> String {
    value.bytes().fold(String::new(), |mut text, byte| {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                text.push(byte.into());
            }
            _ => text.push_str(&format!("%{byte:02X}")),
        }
        text
    })
}

fn substitute(template: &str, values: Values<'_>, encode: fn(&str) -> String) -> String {
    let replace = |found: &Captures<'_>| {
        let value = values.iter().find(|(name, _)| *name == &found[1]);
        value.map(|(_, value)| encode(value)).unwrap_or_default()
    };
    PLACEHOLDER.replace_all(template, replace).into_owned()
}

pub(super) fn check_placeholders(template: &str, allowed: &[&str]) -> Result<(), String> {
    for found in PLACEHOLDER.captures_iter(template) {
        if !allowed.contains(&&found[1]) {
            return Err(format!("has an unknown placeholder {}", &found[0]));
        }
    }
    if PLACEHOLDER.replace_all(template, "").contains(['{', '}']) {
        return Err("has an unmatched brace".into());
    }
    Ok(())
}

fn template_host(template: &str) -> Option<&str> {
    let rest = template.strip_prefix("https://")?;
    rest.split(['/', '?', '#', '\\']).next()
}

pub(super) fn check_template(
    template: &str,
    allowed: &[&str],
    hosts: &[String],
) -> Result<(), String> {
    check_placeholders(template, allowed)?;
    let host = template_host(template).ok_or("must start with https://")?;
    if !hosts.iter().any(|allowed| allowed == host) {
        return Err("must use a host listed in hosts".into());
    }
    if template.contains(['#', '\\']) || template.len() > MAX_URL_BYTES {
        return Err("has a fragment, a backslash or too many characters".into());
    }
    allowed_url(&PLACEHOLDER.replace_all(template, "x"), hosts).map(drop)
}

pub(super) fn is_allowed(url: &Url, hosts: &[String]) -> bool {
    check_url(url).is_ok()
        && url.port().is_none()
        && url
            .host_str()
            .is_some_and(|host| hosts.iter().any(|allowed| allowed == host))
}

fn allowed_url(url: &str, hosts: &[String]) -> Result<Url, String> {
    Url::parse(url)
        .ok()
        .filter(|url| is_allowed(url, hosts))
        .ok_or_else(|| "is not an allowed https URL".into())
}

fn build_path(template: &str, values: Values<'_>, hosts: &[String]) -> Result<Url, String> {
    let url = allowed_url(&substitute(template, values, percent_encode), hosts)?;
    let plain = allowed_url(&PLACEHOLDER.replace_all(template, "x"), hosts)?;
    let shape = |url: &Url| (url.path().split('/').count(), url.path().ends_with('/'));
    if shape(&url) != shape(&plain) {
        return Err("is not an allowed https URL".into());
    }
    Ok(url)
}

pub(super) fn build(
    template: &str,
    query: &[(String, String)],
    values: Values<'_>,
    hosts: &[String],
) -> Result<Url, String> {
    let mut url = build_path(template, values, hosts)?;
    for (name, value) in query {
        let value = substitute(value, values, str::to_owned);
        url.query_pairs_mut().append_pair(name, &value);
    }
    Ok(url)
}
