use std::{collections::BTreeMap, sync::LazyLock};

use regex::Regex;

struct Patterns {
    extra: Regex,
    numbers: [Regex; 3],
}

static PATTERNS: LazyLock<Result<Patterns, regex::Error>> = LazyLock::new(|| {
    Ok(Patterns {
        extra: Regex::new(
            r"(?i)(?:^|[ \[(._\-\\/])(?:samples?|extras?|trailers?|ncop|nced|op|ed|pv|creditless|ova|oad|specials?|sp)(?:[ \])_.\-\\/0-9]|$)",
        )?,
        numbers: [
            Regex::new(
                r"(?i)(?:^|[ ._\-\[(])(?:s[0-9]{1,2}[ ._-]*)?(?:e(?:p(?:isode)?)?\.?|#)[ _-]*([0-9]{1,5}(?:\.[0-9]{1,2})?)(?:v[0-9]+)?(?:$|[ ._\-\[\]()])",
            )?,
            Regex::new(
                r"(?i)[ _][-–—][ _]*([0-9]{1,5}(?:\.[0-9]{1,2})?)(?:v[0-9]+)?(?:$|[ ._\-\[\]()])",
            )?,
            Regex::new(
                r"(?i)(?:^|[ ._\[(])([0-9]{1,4}(?:\.[0-9]{1,2})?)(?:v[0-9]+)?(?:$|[ ._\-\[\]()])",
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

pub(super) fn checked_files<B: AsRef<[u8]>>(
    info: &librqbit::TorrentMetaV1Info<B>,
) -> Result<Vec<(String, u64)>, String> {
    let mut files = Vec::new();
    for file in info
        .iter_file_details()
        .map_err(|error| error.to_string())?
    {
        if file.attrs().symlink {
            return Err("The torrent contains an unsupported symbolic link.".into());
        }
        let components = file.filename.to_vec().map_err(|error| error.to_string())?;
        if components.is_empty() || components.len() > 64 || files.len() >= 10_000 {
            return Err("The torrent has an invalid or oversized file list.".into());
        }
        for component in &components {
            validate_component(component)?;
        }
        files.push((
            components.join("/"),
            if file.attrs().padding { 0 } else { file.len },
        ));
    }
    Ok(files)
}

struct Video {
    index: usize,
    number: Option<f64>,
    explicit: bool,
}

fn video_files<'a>(files: impl Iterator<Item = (&'a str, u64)>) -> Result<Vec<Video>, String> {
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
        if patterns.extra.is_match(path) {
            continue;
        }
        let number = patterns
            .numbers
            .iter()
            .enumerate()
            .find_map(|(i, pattern)| {
                pattern.captures_iter(stem).find_map(|capture| {
                    let value = episode_number(capture.get(1)?.as_str())?;
                    (i < 2 || value < 1900.0).then_some((value, i < 2))
                })
            });
        videos.push(Video {
            index,
            number: number.map(|(value, _)| value),
            explicit: number.is_some_and(|(_, explicit)| explicit),
        });
    }
    Ok(videos)
}

pub(super) fn pack_episodes(files: &[(String, u64)]) -> Result<Vec<u32>, String> {
    let videos = video_files(files.iter().map(|(name, len)| (name.as_str(), *len)))?;
    if videos.len() < 2 {
        return Ok(Vec::new());
    }
    let mut counts = BTreeMap::new();
    for number in videos.into_iter().filter_map(|video| video.number) {
        if number.fract() == 0.0 && (1.0..=9999.0).contains(&number) {
            *counts.entry(number as u32).or_insert(0) += 1;
        }
    }
    Ok(counts
        .into_iter()
        .filter_map(|(n, count)| (count == 1).then_some(n))
        .collect())
}

pub(super) fn select_file<'a>(
    files: impl Iterator<Item = (&'a str, u64)>,
    episode: &str,
) -> Result<usize, String> {
    let videos = video_files(files)?;
    let requested = episode_number(episode);
    match videos.as_slice() {
        [] => return Err("This torrent does not contain a supported episode video.".into()),
        [video] => {
            if let (true, Some(actual), Some(requested)) = (video.explicit, video.number, requested)
            {
                if actual != requested {
                    return Err(format!("The file does not match episode {episode}."));
                }
            }
            return Ok(video.index);
        }
        _ => {}
    }
    let requested =
        requested.ok_or_else(|| "This season pack needs a numeric episode number.".to_string())?;
    let mut matching = videos
        .into_iter()
        .filter_map(|video| (video.number == Some(requested)).then_some(video.index));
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
    use super::{pack_episodes, select_file, validate_component, validate_episode};

    #[test]
    fn pack_listing_and_selection_agree_across_mixed_names_gaps_and_extras() {
        let files = [
            "Extras/Fool Night S01E01.mkv",
            "Fool.Night.S01E12.Epilogue.1080p.NF.WEB-DL.mkv",
            "[Group] Fool Night - 01 [1080p NF WEB-DL HEVC EAC3][MultiSub][23DA25A3].mkv",
            "Fool Night - 02 [720p].mkv",
            "Fool Night (EP02) [1080p].mkv",
            "Fool Night - 03.ass",
            "Specials/Fool Night - 03.mkv",
            "Fool Night OVA - 03.mkv",
            "Fool Night - 04.5.mkv",
            "Fool.Night.05.1080p.WEB.mkv",
            "06 - A title.mp4",
            "Fool Night (07) [1080p].mkv",
            "Fool Night [2026] (1080p).mkv",
        ]
        .map(|path| (path.to_owned(), 200));
        let numbers = pack_episodes(&files).unwrap();
        assert_eq!(numbers, [1, 5, 6, 7, 12]);
        let select = |episode: &str| {
            select_file(
                files.iter().map(|(name, len)| (name.as_str(), *len)),
                episode,
            )
        };
        for (number, index) in numbers.into_iter().zip([2, 9, 10, 11, 1]) {
            assert_eq!(select(&number.to_string()).unwrap(), index);
        }
        assert!(select("02").is_err());
        assert!(select("03").is_err());
        assert!(pack_episodes(&[("Movie.mkv".into(), 1)])
            .unwrap()
            .is_empty());
    }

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
