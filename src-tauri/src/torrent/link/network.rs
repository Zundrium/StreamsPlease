use std::{
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    sync::Arc,
    time::Duration,
};

use crate::http_body::read_bounded_body;
use reqwest::{
    dns::{Addrs, Name, Resolve, Resolving},
    redirect::Policy,
    Url,
};

const MAX_TORRENT_BYTES: usize = 8 * 1024 * 1024;
const MAX_REDIRECTS: usize = 5;
const MAX_TRACKER_LENGTH: usize = 512;

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_documentation()
        || a == 0
        || a >= 224
        || (a == 100 && (64..128).contains(&b))
        || (a == 192 && b == 0 && c == 0)
        || (a == 198 && (b == 18 || b == 19)))
}

fn is_public(ip: IpAddr) -> bool {
    let ip = match ip {
        IpAddr::V4(ip) => return is_public_v4(ip),
        IpAddr::V6(ip) => ip,
    };
    let segments = ip.segments();
    let embedded = Ipv4Addr::from((u32::from(segments[6]) << 16) | u32::from(segments[7]));
    match segments {
        [0, 0, 0, 0, 0, 0xffff, ..] | [0x64, 0xff9b, 0, 0, 0, 0, ..] => is_public_v4(embedded),
        [0x2001, 0 | 0xdb8, ..] | [0x2002, ..] => false,
        [first, ..] => first & 0xe000 == 0x2000,
    }
}

fn literal_ip(url: &Url) -> Option<IpAddr> {
    let host = url.host_str()?;
    host.parse().ok().or_else(|| {
        let bracketed = host.strip_prefix('[')?.strip_suffix(']')?;
        bracketed.parse::<Ipv6Addr>().ok().map(IpAddr::V6)
    })
}

pub(crate) fn check_url(url: &Url) -> Result<(), String> {
    if url.scheme() != "https" || url.host_str().is_none() {
        return Err("Enter a magnet link or an https link to a .torrent file.".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("The link must not contain a username or password.".into());
    }
    if literal_ip(url).is_some_and(|ip| !is_public(ip)) {
        return Err("The link points to a private network address.".into());
    }
    Ok(())
}

pub(super) struct PublicDns;

impl Resolve for PublicDns {
    fn resolve(&self, name: Name) -> Resolving {
        Box::pin(async move {
            let found = tokio::net::lookup_host((name.as_str(), 0)).await?;
            let public: Vec<SocketAddr> = found.filter(|addr| is_public(addr.ip())).collect();
            if public.is_empty() {
                return Err("The link has no public network address.".into());
            }
            Ok(Box::new(public.into_iter()) as Addrs)
        })
    }
}

pub(crate) fn redirect_policy() -> Policy {
    Policy::custom(|attempt| {
        if attempt.previous().len() > MAX_REDIRECTS || check_url(attempt.url()).is_err() {
            attempt.stop()
        } else {
            attempt.follow()
        }
    })
}

// A proxy would resolve the host itself and bypass the public address check.
pub(crate) fn public_client() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .user_agent(concat!("StreamsPlease/", env!("CARGO_PKG_VERSION")))
        .no_proxy()
        .dns_resolver(Arc::new(PublicDns))
}

fn client() -> Result<reqwest::Client, String> {
    public_client()
        .redirect(redirect_policy())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|error| error.to_string())
}

pub(super) async fn download(url: Url) -> Result<Vec<u8>, String> {
    check_url(&url)?;
    let response = client()?
        .get(url)
        .header(
            "Accept",
            "application/x-bittorrent, application/octet-stream",
        )
        .send()
        .await
        .map_err(|_| "The link could not be reached.".to_string())?;
    read_torrent(response).await
}

async fn read_torrent(response: reqwest::Response) -> Result<Vec<u8>, String> {
    if response.status() != reqwest::StatusCode::OK {
        return Err(format!(
            "The link did not return a torrent file ({}).",
            response.status()
        ));
    }
    read_bounded_body(response, MAX_TORRENT_BYTES, "torrent file").await
}

// Only web schemes normalize hosts such as 127.1, so the host is parsed again as https.
pub(crate) fn is_public_host(host: &str) -> bool {
    Url::parse(&format!("https://{host}/")).is_ok_and(|url| {
        let name = url.host_str().unwrap_or_default().trim_end_matches('.');
        name != "localhost"
            && !name.ends_with(".localhost")
            && literal_ip(&url).is_none_or(is_public)
    })
}

pub(crate) fn is_public_tracker(tracker: &str) -> bool {
    tracker.len() <= MAX_TRACKER_LENGTH
        && Url::parse(tracker).is_ok_and(|url| {
            matches!(url.scheme(), "http" | "https" | "udp")
                && url.host_str().is_some_and(is_public_host)
        })
}
