use librqbit::{torrent_from_bytes_ext, ByteBuf, ParsedTorrent};

const MAX_NESTING: usize = 64;

// The torrent parser recurses, so deep nesting would overflow the stack and end the app.
pub(super) fn parse_torrent(bytes: &[u8]) -> Result<ParsedTorrent<ByteBuf<'_>>, String> {
    if scan(bytes) != Some(0) {
        return Err("Malformed or excessively nested torrent metadata.".into());
    }
    torrent_from_bytes_ext(bytes).map_err(|error| format!("Invalid torrent metadata: {error}"))
}

pub(crate) fn map_trackers(
    bytes: &[u8],
    map: impl Fn(&str) -> Option<String>,
) -> Result<Vec<u8>, String> {
    let torrent = parse_torrent(bytes)?;
    let listed = torrent.meta.iter_announce().map(AsRef::as_ref);
    let listed: Vec<_> = listed.map(String::from_utf8_lossy).collect();
    let mapped: Vec<_> = listed.iter().filter_map(|url| map(url)).collect();
    if mapped == listed {
        return Ok(bytes.to_vec());
    }
    Ok(with_trackers(torrent.info_bytes.as_ref(), &mapped))
}

fn with_trackers(info: &[u8], trackers: &[String]) -> Vec<u8> {
    let tiers = trackers.iter().map(|url| format!("l{}:{url}e", url.len()));
    let list = format!("d13:announce-listl{}e4:info", tiers.collect::<String>());
    [list.as_bytes(), info, b"e"].concat()
}

fn scan(mut bytes: &[u8]) -> Option<usize> {
    let mut depth = 0;
    while let Some((&byte, rest)) = bytes.split_first() {
        match byte {
            b'd' | b'l' if depth < MAX_NESTING => depth += 1,
            b'e' if depth > 0 => depth -= 1,
            b'i' => bytes = &rest[rest.iter().position(|byte| *byte == b'e')?..],
            b'0'..=b'9' => bytes = skip_string(bytes)?,
            _ => return None,
        }
        bytes = bytes.get(1..)?;
    }
    Some(depth)
}

fn skip_string(bytes: &[u8]) -> Option<&[u8]> {
    let colon = bytes.iter().position(|byte| *byte == b':')?;
    let digits = std::str::from_utf8(&bytes[..colon]).ok()?;
    let length = digits.parse::<usize>().ok()?;
    bytes.get(colon.checked_add(length)?..)
}

#[test]
fn rejects_truncated_values_and_skips_encoded_strings() {
    assert_eq!(scan(b"d99999999999999999999:a"), None);
    assert_eq!(scan(b"5:ab"), None);
    assert_eq!(scan(b"li5"), None);
    assert_eq!(scan(b"d1:a3:lll1:bi-5ee"), Some(0));
}
