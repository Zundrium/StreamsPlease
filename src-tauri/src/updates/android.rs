use super::GithubRelease;

pub struct AndroidUpdate {
    version: String,
    notes: Option<String>,
    url: String,
    size: u64,
    sha256: String,
}

type ReleaseVersion = (u64, u64, u64, bool);

fn parse_version(tag: &str) -> Option<ReleaseVersion> {
    let mut parts = tag
        .strip_prefix('v')?
        .split('.')
        .map(|part| part.parse().ok());
    let version = (parts.next()??, parts.next()??, parts.next()??, true);
    parts.next().is_none().then_some(version)
}

fn parse_sha256(digest: &str) -> Option<String> {
    let hash = digest.strip_prefix("sha256:")?;
    (hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .then(|| hash.to_ascii_lowercase())
}

fn apk_architecture(arch: &str) -> Option<&'static str> {
    match arch {
        "aarch64" => Some("arm64"),
        "arm" => Some("arm"),
        "x86" => Some("x86"),
        "x86_64" => Some("x86_64"),
        _ => None,
    }
}

fn android_update(release: GithubRelease, architecture: &str) -> Option<AndroidUpdate> {
    let version = release.tag_name.strip_prefix('v')?.to_string();
    let name = format!("StreamsPlease-{version}-android-{architecture}.apk");
    let asset = release
        .assets
        .into_iter()
        .find(|asset| asset.name == name)?;
    Some(AndroidUpdate {
        version,
        notes: release.body,
        url: asset.url,
        size: asset.size,
        sha256: parse_sha256(asset.digest.as_deref()?)?,
    })
}

fn newest_update(
    releases: Vec<GithubRelease>,
    current: ReleaseVersion,
    architecture: &str,
) -> Option<AndroidUpdate> {
    releases
        .into_iter()
        .filter(|release| !release.draft)
        .filter_map(|release| {
            let version = parse_version(&release.tag_name).filter(|version| *version > current)?;
            Some((version, android_update(release, architecture)?))
        })
        .max_by_key(|(version, _)| *version)
        .map(|(_, update)| update)
}

#[cfg(target_os = "android")]
mod commands;
#[cfg(target_os = "android")]
mod download;
mod progress;

#[cfg(target_os = "android")]
pub use commands::*;

#[cfg(test)]
mod tests;
