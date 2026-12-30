use std::{
    borrow::Cow,
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

use reqwest::{
    header::{HeaderMap, HeaderName, HeaderValue, ACCEPT, RETRY_AFTER},
    Method, StatusCode, Url,
};
use serde_json::Value;
use tokio::sync::Semaphore;

use crate::http_body::read_bounded_body;

pub(super) const MAX_JSON_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
pub(super) const NETWORK_COOLDOWN: Duration = Duration::from_secs(30);
pub(super) const REJECTED_COOLDOWN: Duration = Duration::from_secs(5 * 60);
const SERVER_COOLDOWN: Duration = Duration::from_secs(60);
const DEFAULT_RATE_COOLDOWN_SECONDS: u64 = 30;
const MAX_RATE_COOLDOWN_SECONDS: u64 = 5 * 60;

pub(crate) type ResponseInterpreter =
    fn(&ProviderPolicy, &ProviderResponse) -> Result<Value, ProviderFailure>;

#[derive(Clone)]
pub(crate) struct ProviderPolicy {
    pub(crate) label: Cow<'static, str>,
    pub(crate) accept: &'static str,
    pub(crate) max_concurrent_requests: usize,
    pub(crate) request_interval: Duration,
    pub(crate) cache_ttl: Duration,
    pub(crate) cache_limit: usize,
    pub(crate) max_response_bytes: usize,
    pub(crate) network_cooldown: Option<Duration>,
    pub(crate) interpret: ResponseInterpreter,
}

impl ProviderPolicy {
    pub(super) fn transport_failure(&self, message: String) -> ProviderFailure {
        match self.network_cooldown {
            Some(duration) => ProviderFailure::cooldown(
                duration,
                format!("{message} This request will not retry automatically."),
            ),
            None => ProviderFailure::new(message),
        }
    }
}

pub(crate) struct ProviderResponse {
    pub(super) status: StatusCode,
    pub(super) retry_after: Option<String>,
    pub(super) body: Vec<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Penalty {
    Cooldown(Duration),
    Block(Duration),
}

#[derive(Debug)]
pub(crate) struct ProviderFailure {
    pub(super) penalty: Option<Penalty>,
    pub(super) message: String,
}

impl ProviderFailure {
    pub(super) fn new(message: impl Into<String>) -> Self {
        Self {
            penalty: None,
            message: message.into(),
        }
    }

    pub(super) fn cooldown(duration: Duration, message: impl Into<String>) -> Self {
        Self {
            penalty: Some(Penalty::Cooldown(duration)),
            message: message.into(),
        }
    }

    pub(super) fn block(duration: Duration, message: impl Into<String>) -> Self {
        Self {
            penalty: Some(Penalty::Block(duration)),
            message: message.into(),
        }
    }
}

struct CacheEntry {
    expires_at: Instant,
    value: Value,
}

pub(super) struct RequestControl {
    cache: HashMap<String, CacheEntry>,
    blocked: Option<(Instant, String)>,
    cooldown_until: Option<Instant>,
    next_request_at: Instant,
}

impl RequestControl {
    pub(super) fn new(now: Instant) -> Self {
        Self {
            cache: HashMap::new(),
            blocked: None,
            cooldown_until: None,
            next_request_at: now,
        }
    }

    pub(super) fn cached(&mut self, key: &str, now: Instant) -> Option<Value> {
        self.cache.retain(|_, entry| entry.expires_at > now);
        self.cache.get(key).map(|entry| entry.value.clone())
    }

    pub(super) fn store(
        &mut self,
        key: String,
        value: Value,
        policy: &ProviderPolicy,
        now: Instant,
    ) {
        self.cache.retain(|_, entry| entry.expires_at > now);
        if !self.cache.contains_key(&key) && self.cache.len() >= policy.cache_limit {
            self.evict_oldest();
        }
        let expires_at = now + policy.cache_ttl;
        self.cache.insert(key, CacheEntry { expires_at, value });
    }

    fn evict_oldest(&mut self) {
        let oldest = self.cache.iter().min_by_key(|(_, entry)| entry.expires_at);
        if let Some(key) = oldest.map(|(key, _)| key.clone()) {
            self.cache.remove(&key);
        }
    }

    #[cfg(test)]
    pub(super) fn cache_len(&self) -> usize {
        self.cache.len()
    }

    pub(super) fn ensure_available(&mut self, label: &str, now: Instant) -> Result<(), String> {
        if let Some((until, message)) = &self.blocked {
            if *until > now {
                return Err(message.clone());
            }
        }
        self.blocked = None;
        self.check_cooldown(label, now)
    }

    fn check_cooldown(&mut self, label: &str, now: Instant) -> Result<(), String> {
        let Some(until) = self.cooldown_until else {
            return Ok(());
        };
        if until <= now {
            self.cooldown_until = None;
            return Ok(());
        }
        let remaining = until.saturating_duration_since(now);
        let seconds = remaining.as_secs() + u64::from(remaining.subsec_nanos() > 0);
        Err(format!(
            "{label} requests are cooling down. Try again in {seconds} seconds."
        ))
    }

    pub(super) fn reserve(
        &mut self,
        policy: &ProviderPolicy,
        now: Instant,
    ) -> Result<Duration, String> {
        self.ensure_available(&policy.label, now)?;
        let request_at = self.next_request_at.max(now);
        self.next_request_at = request_at + policy.request_interval;
        Ok(request_at.saturating_duration_since(now))
    }

    pub(super) fn penalize(&mut self, penalty: Penalty, message: &str, now: Instant) {
        match penalty {
            Penalty::Cooldown(duration) => self.cooldown_until = Some(now + duration),
            Penalty::Block(duration) => self.blocked = Some((now + duration, message.to_owned())),
        }
    }
}

pub(crate) type BodyReader = Box<dyn FnOnce(&[u8]) -> Result<Value, String> + Send>;

pub(crate) struct ParsedRequest {
    pub(crate) key: String,
    pub(crate) url: Url,
    pub(crate) headers: HeaderMap,
    pub(crate) parse: BodyReader,
}

pub(crate) struct ProviderHttp {
    http: reqwest::Client,
    policy: Cow<'static, ProviderPolicy>,
    headers: HeaderMap,
    in_flight: Semaphore,
    control: Mutex<RequestControl>,
}

impl ProviderHttp {
    pub(super) fn new(http: reqwest::Client, policy: &'static ProviderPolicy) -> Self {
        Self::with_policy(http, Cow::Borrowed(policy))
    }

    pub(crate) fn with_policy(http: reqwest::Client, policy: Cow<'static, ProviderPolicy>) -> Self {
        let mut headers = HeaderMap::new();
        headers.insert(ACCEPT, HeaderValue::from_static(policy.accept));
        Self {
            http,
            in_flight: Semaphore::new(policy.max_concurrent_requests),
            policy,
            headers,
            control: Mutex::new(RequestControl::new(Instant::now())),
        }
    }

    pub(super) fn with_header(mut self, name: HeaderName, value: HeaderValue) -> Self {
        self.headers.insert(name, value);
        self
    }

    pub(super) async fn get_json(&self, url: Url) -> Result<Value, String> {
        let cache_key = url.as_str().to_owned();
        self.request(Method::GET, url, None, cache_key).await
    }

    pub(crate) async fn get_parsed(&self, request: ParsedRequest) -> Result<Value, String> {
        if let Some(value) = self.cached(&request.key)? {
            return Ok(value);
        }
        let _permit = self.acquire().await?;
        if let Some(value) = self.cached(&request.key)? {
            return Ok(value);
        }
        self.wait_for_slot().await?;
        self.send_parsed(request).await
    }

    async fn send_parsed(&self, request: ParsedRequest) -> Result<Value, String> {
        let parse = request.parse;
        let get = self.build_request(Method::GET, request.url, None);
        let response = self.send(get.headers(request.headers)).await?;
        check_status(&self.policy, &response).map_err(|failure| self.reject(failure))?;
        let value = tokio::task::spawn_blocking(move || parse(&response.body))
            .await
            .map_err(|_| format!("The {} response could not be read.", self.policy.label))??;
        self.store(request.key, value)
    }

    pub(super) async fn post_json(&self, url: Url, body: &Value) -> Result<Value, String> {
        let serialized = serde_json::to_string(body).map_err(|error| {
            format!(
                "The {} request could not be prepared: {error}",
                self.policy.label
            )
        })?;
        let cache_key = format!("{url} {serialized}");
        self.request(Method::POST, url, Some(body), cache_key).await
    }

    async fn request(
        &self,
        method: Method,
        url: Url,
        body: Option<&Value>,
        cache_key: String,
    ) -> Result<Value, String> {
        if let Some(value) = self.cached(&cache_key)? {
            return Ok(value);
        }
        let _permit = self.acquire().await?;
        self.queued_request(method, url, body, cache_key).await
    }

    async fn queued_request(
        &self,
        method: Method,
        url: Url,
        body: Option<&Value>,
        cache_key: String,
    ) -> Result<Value, String> {
        if let Some(value) = self.cached(&cache_key)? {
            return Ok(value);
        }
        self.wait_for_slot().await?;
        let request = self.build_request(method, url, body);
        let response = self.send(request).await?;
        self.interpret_and_store(response, cache_key)
    }

    fn cached(&self, key: &str) -> Result<Option<Value>, String> {
        self.with_control(|control, now| Ok(control.cached(key, now)))
    }

    async fn acquire(&self) -> Result<tokio::sync::SemaphorePermit<'_>, String> {
        self.in_flight
            .acquire()
            .await
            .map_err(|_| format!("The {} request queue is unavailable.", self.policy.label))
    }

    async fn wait_for_slot(&self) -> Result<(), String> {
        let wait = self.with_control(|control, now| control.reserve(&self.policy, now))?;
        if !wait.is_zero() {
            tokio::time::sleep(wait).await;
        }
        self.with_control(|control, now| control.ensure_available(&self.policy.label, now))
    }

    async fn send(&self, request: reqwest::RequestBuilder) -> Result<ProviderResponse, String> {
        let response = request.send().await.map_err(|error| {
            let label = &self.policy.label;
            let message = format!("{label} is unreachable: {}.", error.without_url());
            self.reject(self.policy.transport_failure(message))
        })?;
        self.read_response(response).await
    }

    fn build_request(
        &self,
        method: Method,
        url: Url,
        body: Option<&Value>,
    ) -> reqwest::RequestBuilder {
        let request = self.http.request(method, url).headers(self.headers.clone());
        match body {
            Some(data) => request.json(data),
            None => request,
        }
    }

    async fn read_response(&self, response: reqwest::Response) -> Result<ProviderResponse, String> {
        let status = response.status();
        let retry_after = response
            .headers()
            .get(RETRY_AFTER)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        let body = self.read_body(response).await?;
        Ok(ProviderResponse {
            status,
            retry_after,
            body,
        })
    }

    async fn read_body(&self, response: reqwest::Response) -> Result<Vec<u8>, String> {
        let success = response.status().is_success();
        let policy = &self.policy;
        match read_bounded_body(response, policy.max_response_bytes, &policy.label).await {
            Ok(body) => Ok(body),
            Err(error) if success => Err(self.reject(policy.transport_failure(error))),
            Err(_) => Ok(Vec::new()),
        }
    }

    fn interpret_and_store(
        &self,
        response: ProviderResponse,
        key: String,
    ) -> Result<Value, String> {
        let value = (self.policy.interpret)(&self.policy, &response)
            .map_err(|failure| self.reject(failure))?;
        self.store(key, value)
    }

    fn store(&self, key: String, value: Value) -> Result<Value, String> {
        self.with_control(|control, now| {
            control.store(key, value.clone(), &self.policy, now);
            Ok(value)
        })
    }

    fn with_control<T>(
        &self,
        operation: impl FnOnce(&mut RequestControl, Instant) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut control = self
            .control
            .lock()
            .map_err(|_| format!("The {} request state is unavailable.", self.policy.label))?;
        operation(&mut control, Instant::now())
    }

    fn reject(&self, failure: ProviderFailure) -> String {
        if let Some(penalty) = failure.penalty {
            if let Err(error) = self.with_control(|control, now| {
                control.penalize(penalty, &failure.message, now);
                Ok(())
            }) {
                return error;
            }
        }
        failure.message
    }
}

pub(crate) fn interpret_json(
    policy: &ProviderPolicy,
    response: &ProviderResponse,
) -> Result<Value, ProviderFailure> {
    check_status(policy, response)?;
    serde_json::from_slice(&response.body).map_err(|error| {
        policy.transport_failure(format!("{} returned invalid JSON: {error}", policy.label))
    })
}

pub(super) fn check_status(
    policy: &ProviderPolicy,
    response: &ProviderResponse,
) -> Result<(), ProviderFailure> {
    let label = &policy.label;
    match response.status {
        StatusCode::TOO_MANY_REQUESTS => Err(rate_limited(label, response.retry_after.as_deref())),
        StatusCode::FORBIDDEN => Err(rejected(label)),
        status if status.is_server_error() => Err(server_error(label, status)),
        status if status.is_success() => Ok(()),
        status => Err(ProviderFailure::new(format!(
            "{label} returned an HTTP {status} error."
        ))),
    }
}

fn rate_limited(label: &str, retry_after: Option<&str>) -> ProviderFailure {
    let cooldown = rate_limit_cooldown(retry_after);
    ProviderFailure::cooldown(
        cooldown,
        format!(
            "{label} is rate limiting requests. Try again in {} seconds; this request will not retry automatically.",
            cooldown.as_secs()
        ),
    )
}

fn rejected(label: &str) -> ProviderFailure {
    ProviderFailure::cooldown(
        REJECTED_COOLDOWN,
        format!(
            "{label} rejected this request (HTTP 403); this request will not retry automatically."
        ),
    )
}

fn server_error(label: &str, status: StatusCode) -> ProviderFailure {
    ProviderFailure::cooldown(
        SERVER_COOLDOWN,
        format!("{label} returned an HTTP {status} server error; this request will not retry automatically."),
    )
}

pub(super) fn retry_after_seconds(retry_after: Option<&str>) -> Option<u64> {
    retry_after
        .and_then(|value| value.trim().parse::<u64>().ok())
        .map(|seconds| seconds.clamp(1, MAX_RATE_COOLDOWN_SECONDS))
}

pub(super) fn rate_limit_cooldown(retry_after: Option<&str>) -> Duration {
    Duration::from_secs(retry_after_seconds(retry_after).unwrap_or(DEFAULT_RATE_COOLDOWN_SECONDS))
}

#[cfg(test)]
mod tests;
