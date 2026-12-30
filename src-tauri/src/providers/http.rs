use std::{borrow::Cow, future::Future, time::Duration};

use reqwest::{
    header::{HeaderMap, HeaderName, HeaderValue, ACCEPT, ACCEPT_LANGUAGE, REFERER},
    redirect::Policy,
    Client, StatusCode, Url,
};
use serde_json::Value;

use super::{
    config::{Attempt, HeaderField, Limits, Operation, Parse, ProviderConfig},
    template::{build, is_allowed, Values},
    validate::MAX_DOCUMENT_BYTES,
};
use crate::{
    catalog::http::{interpret_json, BodyReader, ParsedRequest, ProviderHttp, ProviderPolicy},
    http_body::read_bounded_body,
    torrent::link::network::{check_url, public_client, redirect_policy},
};

const MAX_REDIRECTS: usize = 5;

pub(super) struct Page<'a> {
    pub parse: &'a Parse,
    pub url: &'a Url,
    pub limit: usize,
}

pub(super) type Reader = fn(&Page<'_>, &[u8]) -> Result<Value, String>;

pub(crate) struct Provider {
    pub(super) config: ProviderConfig,
    pub(super) prefix: Option<String>,
    pub(super) client: Client,
    limits: Limits,
    http: ProviderHttp,
}

fn provider_redirects(hosts: Vec<String>) -> Policy {
    Policy::custom(move |attempt| {
        if attempt.previous().len() > MAX_REDIRECTS || !is_allowed(attempt.url(), &hosts) {
            attempt.stop()
        } else {
            attempt.follow()
        }
    })
}

fn policy(config: &ProviderConfig, limits: &Limits) -> ProviderPolicy {
    let cooldown = Duration::from_secs(limits.cooldown_seconds);
    ProviderPolicy {
        label: Cow::Owned(config.label.clone()),
        accept: "*/*",
        max_concurrent_requests: limits.concurrency,
        request_interval: Duration::from_millis(limits.interval_ms),
        cache_ttl: Duration::from_secs(limits.cache_seconds),
        cache_limit: 64,
        max_response_bytes: limits.max_bytes,
        network_cooldown: (!cooldown.is_zero()).then_some(cooldown),
        interpret: interpret_json,
    }
}

pub(super) async fn first_success<T>(
    attempts: impl Iterator<Item = impl Future<Output = Result<T, String>>>,
) -> Result<T, String> {
    let mut reason = None;
    for attempt in attempts {
        match attempt.await {
            Ok(value) => return Ok(value),
            Err(error) => reason = reason.or(Some(error)),
        }
    }
    Err(reason.unwrap_or_default())
}

fn client(config: &ProviderConfig, limits: &Limits) -> Result<Client, String> {
    public_client()
        .referer(false)
        .redirect(provider_redirects(config.hosts.clone()))
        .timeout(Duration::from_secs(limits.timeout_seconds))
        .build()
        .map_err(|error| error.to_string())
}

impl Provider {
    pub(super) fn new(config: ProviderConfig) -> Result<Self, String> {
        let limits = config.limits.clamped();
        let client = client(&config, &limits)?;
        let policy = Cow::Owned(policy(&config, &limits));
        Ok(Self {
            http: ProviderHttp::with_policy(client.clone(), policy),
            prefix: config.page_prefix(),
            client,
            limits,
            config,
        })
    }

    pub(super) async fn run(
        &self,
        (name, operation): (&str, &Operation),
        values: Values<'_>,
        read: Reader,
    ) -> Result<Value, String> {
        let attempts = operation.attempts.iter().enumerate();
        let requests = attempts
            .map(|(index, item)| self.request(format!("{name} {index}"), item, values, read));
        let send = |request| async move { self.http.get_parsed(request?).await };
        first_success(requests.map(send)).await
    }

    fn request(
        &self,
        name: String,
        attempt: &Attempt,
        values: Values<'_>,
        read: Reader,
    ) -> Result<ParsedRequest, String> {
        let url = self.url(attempt, values)?;
        Ok(ParsedRequest {
            key: format!("{name} {url}"),
            headers: headers(attempt)?,
            parse: self.reader(attempt, &url, read),
            url,
        })
    }

    fn url(&self, attempt: &Attempt, values: Values<'_>) -> Result<Url, String> {
        build(&attempt.url, &attempt.query, values, &self.config.hosts)
            .map_err(|problem| format!("The {} request {problem}.", self.config.label))
    }

    fn reader(&self, attempt: &Attempt, url: &Url, read: Reader) -> BodyReader {
        let (parse, url) = (attempt.parse.clone(), url.clone());
        let (label, limit) = (self.config.label.clone(), self.limits.max_results);
        Box::new(move |body| {
            let page = Page {
                parse: &parse,
                url: &url,
                limit,
            };
            read(&page, body).map_err(|problem| format!("{label} {problem}."))
        })
    }
}

fn headers(attempt: &Attempt) -> Result<HeaderMap, String> {
    let mut headers = HeaderMap::new();
    for (field, value) in &attempt.headers {
        let name: HeaderName = match field {
            HeaderField::Accept => ACCEPT,
            HeaderField::AcceptLanguage => ACCEPT_LANGUAGE,
            HeaderField::Referer => REFERER,
        };
        let value = HeaderValue::from_str(value).map_err(|error| error.to_string())?;
        headers.insert(name, value);
    }
    Ok(headers)
}

pub(crate) fn config_url(text: &str) -> Result<Url, String> {
    let invalid = "Enter an https link to a provider configuration.";
    let url = Url::parse(text.trim()).map_err(|_| invalid.to_string())?;
    if text.len() > 2048 || url.scheme() != "https" {
        return Err(invalid.into());
    }
    check_url(&url)?;
    Ok(url)
}

fn config_client() -> reqwest::Result<Client> {
    public_client()
        .referer(false)
        .redirect(redirect_policy())
        .timeout(Duration::from_secs(20))
        .build()
}

pub(super) async fn fetch_config(url: Url) -> Result<Vec<u8>, String> {
    let unreachable = |_| "The provider configuration could not be reached.".to_string();
    let request = config_client().map_err(unreachable)?.get(url);
    let request = request.header(ACCEPT, "application/json");
    let response = request.send().await.map_err(unreachable)?;
    let status = response.status();
    if status != StatusCode::OK {
        return Err(format!(
            "The provider configuration link returned {status}."
        ));
    }
    read_bounded_body(response, MAX_DOCUMENT_BYTES, "configuration")
        .await
        .map_err(|_| "The provider configuration is incomplete or larger than 256 KB.".into())
}
