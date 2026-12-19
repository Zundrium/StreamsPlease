use std::sync::LazyLock;

use regex::Regex;

struct Patterns {
    extra: Regex,
    numbers: [Regex; 3],
}

static PATTERNS: LazyLock<Result<Patterns, regex::Error>> = LazyLock::new(|| {
    Ok(Patterns {
        extra: Regex::new(
            r"(?i)(?:^|[ \[._\-\\/])(?:samples?|extras?|trailers?|ncop|nced|op|ed|pv|creditless)(?:[ \]_.\-\\/0-9]|$)",
        )?,
        numbers: [
            Regex::new(
                r"(?i)(?:^|[ ._\-\[])(?:s[0-9]{1,2}[ ._-]*)?(?:e(?:p(?:isode)?)?\.?|#)[ _-]*([0-9]{1,5}(?:\.[0-9]{1,2})?)(?:v[0-9]+)?(?:$|[ ._\-\[\]()])",
            )?,
            Regex::new(
                r"(?i)[ _][-–—][ _]*([0-9]{1,5}(?:\.[0-9]{1,2})?)(?:v[0-9]+)?(?:$|[ ._\-\[\]()])",
            )?,
            Regex::new(
                r"(?i)(?:^|[ ._\[])([0-9]{1,4}(?:\.[0-9]{1,2})?)(?:v[0-9]+)?(?:$|[ _\-\[\]()])",
            )?,
        ],
    })
});

pub(super) fn validate_episode(episode: &str) -> Result<(), String> {
    if episode.trim().is_empty() || episode.len() > 16 || episode.chars().any(char::is_control) {
        return Err("The requested episode is invalid.".into());
    }
    Ok(())
}

pub(super) fn validate_component(part: &str) -> Result<(), String> {
    let stem = part
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "NUL" | "PRN" | "AUX")
        || matches!(
            stem.as_bytes(),
            [b'C', b'O', b'M', b'0'..=b'9'] | [b'L', b'P', b'T', b'0'..=b'9']
        );
    if part.is_empty()
        || part.ends_with(['.', ' '])
        || part.chars().any(char::is_control)
        || part.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        || reserved
    {
        return Err("The torrent contains an unsafe file path.".into());
    }
    Ok(())
}

fn episode_number(value: &str) -> Option<f64> {
    let main = match value.split_once(['v', 'V']) {
        Some((main, version))
            if !version.is_empty() && version.bytes().all(|n| n.is_ascii_digit()) =>
        {
            main
        }
        Some(_) => return None,
        None => value,
    };
    if !main.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        return None;
    }
    main.parse::<f64>().ok()
}

pub(super) fn select_file<'a>(
    files: impl Iterator<Item = (&'a str, u64)>,
    episode: &str,
) -> Result<usize, String> {
    let patterns = PATTERNS.as_ref().map_err(|error| error.to_string())?;
    let mut videos = Vec::new();
    for (index, (path, length)) in files.enumerate() {
        let name = path.rsplit(['/', '\\']).next().unwrap_or_default();
        let Some((stem, ext)) = name.rsplit_once('.') else {
            continue;
        };
        if length == 0
            || !matches!(
                ext.to_ascii_lowercase().as_str(),
                "mkv" | "mk3d" | "mp4" | "m4v" | "mov" | "webm" | "avi" | "ts" | "m2ts"
            )
        {
            continue;
        }
        if !patterns.extra.is_match(path) {
            videos.push((index, stem));
        }
    }
    let number = |name: &str, patterns: &[Regex]| {
        patterns.iter().find_map(|pattern| {
            let capture = pattern.captures(name)?;
            episode_number(capture.get(1)?.as_str())
        })
    };
    let requested = episode_number(episode);
    match videos.as_slice() {
        [] => return Err("This torrent does not contain a supported episode video.".into()),
        [(index, name)] => {
            if let (Some(actual), Some(requested)) =
                (number(name, &patterns.numbers[..2]), requested)
            {
                if actual != requested {
                    return Err(format!("The file does not match episode {episode}."));
                }
            }
            return Ok(*index);
        }
        _ => {}
    }
    let requested =
        requested.ok_or_else(|| "This season pack needs a numeric episode number.".to_string())?;
    let mut matching = videos.into_iter().filter_map(|(index, name)| {
        (number(name, &patterns.numbers) == Some(requested)).then_some(index)
    });
    let selected = matching.next().ok_or_else(|| {
        format!("Episode {episode} could not be located in the files of this torrent.")
    })?;
    if matching.next().is_some() {
        return Err(format!(
            "More than one file matches episode {episode} in this torrent."
        ));
    }
    Ok(selected)
}

#[cfg(test)]
mod tests {
    use super::{select_file, validate_component, validate_episode};

    #[test]
    fn selects_episode_in_original_file_order_without_extras() {
        let files = [
            ("Extras/NCOP - 01.mkv", 10),
            ("Episode 1.ass", 1),
            ("[Group] Example - 01 [1080p].mkv", 200),
            ("Example - 11.mkv", 900),
            ("Example.S01E02.1080p.MKV", 500),
            ("Example - 03v2 [ABC].mp4", 600),
            ("Example - 03.5.mkv", 100),
            ("04.mkv", 444),
            ("Example Ep. 05.mkv", 450),
        ];
        for (requested, expected) in [
            ("1", 2),
            ("02", 4),
            ("03", 5),
            ("3.5", 6),
            ("04", 7),
            ("5", 8),
        ] {
            assert_eq!(select_file(files.into_iter(), requested).unwrap(), expected);
        }
        assert!(select_file(files.into_iter(), "6").is_err());
    }

    #[test]
    fn refuses_ambiguous_or_missing_episode_instead_of_playing_largest_video() {
        let files = [("Show S01E01.mkv", 100), ("Show S02E01.mkv", 900)];
        assert!(select_file(files.into_iter(), "01").is_err());
        assert!(select_file(files.into_iter(), "02").is_err());
        assert!(select_file([("Show S01E11.mkv", 90)].into_iter(), "01").is_err());
        assert_eq!(
            select_file([("86 - 01.mkv", 7), ("86 - 02.mkv", 12)].into_iter(), "02").unwrap(),
            1
        );
        assert!(select_file([("zero.mkv", 0), ("readme.txt", 5)].into_iter(), "01").is_err());
        assert_eq!(
            select_file([("Movie.mkv", 50)].into_iter(), "01").unwrap(),
            0
        );
    }

    #[test]
    fn rejects_invalid_selection_inputs() {
        for name in [
            "..", ".", "C:", "aux.mkv", "NUL", "a\\b", "x/y", "short. ", "a\0b",
        ] {
            assert!(validate_component(name).is_err());
        }
        assert!(validate_component("[Group] Show - 01.mkv").is_ok());
        for episode in ["", " ", "01\n", "12345678901234567"] {
            assert!(validate_episode(episode).is_err());
        }
    }
}
