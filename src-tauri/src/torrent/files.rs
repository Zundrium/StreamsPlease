use librqbit::{FileDetails, TorrentMetaV1Info};

fn reserved_name(part: &str) -> bool {
    let stem = part
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "NUL" | "PRN" | "AUX")
        || matches!(
            stem.as_bytes(),
            [b'C', b'O', b'M', b'0'..=b'9'] | [b'L', b'P', b'T', b'0'..=b'9']
        )
}

pub(super) fn validate_component(part: &str) -> Result<(), String> {
    if part.is_empty()
        || part.ends_with(['.', ' '])
        || part.chars().any(char::is_control)
        || part.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        || reserved_name(part)
    {
        return Err("The torrent contains an unsafe file path.".into());
    }
    Ok(())
}

fn checked_file<B: AsRef<[u8]>>(
    file: FileDetails<'_, B>,
    index: usize,
) -> Result<(String, u64), String> {
    let attributes = file.attrs();
    if attributes.symlink {
        return Err("The torrent contains an unsupported symbolic link.".into());
    }
    let components = file.filename.to_vec().map_err(|error| error.to_string())?;
    let path = checked_path(&components, index)?;
    Ok((path, if attributes.padding { 0 } else { file.len }))
}

pub(super) fn checked_path(components: &[String], index: usize) -> Result<String, String> {
    if components.is_empty() || components.len() > 64 || index >= 10_000 {
        return Err("The torrent has an invalid or oversized file list.".into());
    }
    for component in components {
        validate_component(component)?;
    }
    Ok(components.join("/"))
}

pub(super) fn checked_files<B: AsRef<[u8]>>(
    info: &TorrentMetaV1Info<B>,
) -> Result<Vec<(String, u64)>, String> {
    info.iter_file_details()
        .map_err(|error| error.to_string())?
        .enumerate()
        .map(|(index, file)| checked_file(file, index))
        .collect()
}
