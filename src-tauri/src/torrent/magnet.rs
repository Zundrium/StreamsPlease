use librqbit::Magnet;

const MAX_PLAYBACK_MAGNET_BYTES: usize = 32_768;
pub(crate) const MAX_ROOM_MAGNET_BYTES: usize = 8_192;

pub(crate) fn validate_magnet(magnet: &str) -> Result<(), String> {
    let trimmed = magnet.trim();
    if trimmed.len() > MAX_PLAYBACK_MAGNET_BYTES {
        return Err("The magnet link is unexpectedly long.".into());
    }
    if !trimmed.starts_with("magnet:?") || !trimmed.contains("xt=urn:btih:") {
        return Err("Enter a valid BitTorrent magnet link with an info hash.".into());
    }
    Ok(())
}

pub(crate) fn magnet_info_hash(magnet: &str) -> Result<String, String> {
    if reqwest::Url::parse(magnet).is_ok_and(|url| url.query_pairs().any(|(key, _)| key == "so")) {
        return Err("File selection must come from the requested episode.".into());
    }
    v1_info_hash(magnet)
}

pub(crate) fn v1_info_hash(magnet: &str) -> Result<String, String> {
    Magnet::parse(magnet)
        .ok()
        .and_then(|magnet| magnet.as_id20())
        .map(|id| id.as_string())
        .ok_or_else(|| "Enter a valid BitTorrent magnet link with a v1 info hash.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_v1_magnet_links() {
        assert!(validate_magnet("magnet:?xt=urn:btih:0123456789abcdef").is_ok());
    }

    #[test]
    fn rejects_non_magnet_input() {
        assert!(validate_magnet("https://example.com/video.mkv").is_err());
    }

    #[test]
    fn playback_limit_counts_bytes_after_trimming() {
        let prefix = format!("magnet:?xt=urn:btih:{}&dn=", "a".repeat(40));
        let padding = "a".repeat(MAX_PLAYBACK_MAGNET_BYTES - prefix.len() - "é".len());
        let magnet = format!("{prefix}{padding}é");
        assert!(validate_magnet(&format!("  {magnet}  ")).is_ok());
        assert!(validate_magnet(&format!("{magnet}a")).is_err());
    }

    #[test]
    fn file_selection_cannot_be_overridden_by_magnet_parameters() {
        let magnet = format!("magnet:?xt=urn:btih:{}&so=0-5", "a".repeat(40));
        assert!(magnet_info_hash(&magnet).is_err());
    }

    #[test]
    fn extracts_lowercase_info_hash_from_magnets() {
        let magnet = "magnet:?xt=urn:btih:08ADA5A7A6183AAE1E09D831DF6748D566095A10&dn=Sintel";
        assert_eq!(
            magnet_info_hash(magnet).as_deref(),
            Ok("08ada5a7a6183aae1e09d831df6748d566095a10")
        );
        assert!(magnet_info_hash("magnet:?xt=urn:btih:0123").is_err());
    }
}
