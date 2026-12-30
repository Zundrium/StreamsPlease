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
        numbers: number_patterns()?,
    })
});

fn number_patterns() -> Result<[Regex; 3], regex::Error> {
    Ok([
        Regex::new(
            r"(?i)(?:^|[ ._\-\[(])(?:s[0-9]{1,2}[ ._-]*)?(?:e(?:p(?:isode)?)?\.?|#)[ _-]*([0-9]{1,5}(?:\.[0-9]{1,2})?)(?:v[0-9]+)?(?:$|[ ._\-\[\]()])",
        )?,
        Regex::new(
            r"(?i)[ _][-–—][ _]*([0-9]{1,5}(?:\.[0-9]{1,2})?)(?:v[0-9]+)?(?:$|[ ._\-\[\]()])",
        )?,
        Regex::new(
            r"(?i)(?:^|[ ._\[(])([0-9]{1,4}(?:\.[0-9]{1,2})?)(?:v[0-9]+)?(?:$|[ ._\-\[\]()])",
        )?,
    ])
}

pub(super) fn validate_episode(episode: &str) -> Result<(), String> {
    if episode.trim().is_empty() || episode.len() > 16 || episode.chars().any(char::is_control) {
        return Err("The requested episode is invalid.".into());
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

pub(super) fn choose_file<'a>(
    files: impl Iterator<Item = (&'a str, u64)>,
    episode: Option<&str>,
) -> Result<usize, String> {
    match episode {
        Some(episode) => select_file(files, episode),
        None => files
            .enumerate()
            .filter(|(_, (name, length))| *length > 0 && is_video(name))
            .max_by_key(|(_, (_, length))| *length)
            .map(|(index, _)| index)
            .ok_or_else(|| "This torrent does not contain a supported video file.".into()),
    }
}

pub(super) fn is_video(name: &str) -> bool {
    name.rsplit_once('.').is_some_and(|(_, extension)| {
        matches!(
            extension.to_ascii_lowercase().as_str(),
            "mkv" | "mk3d" | "mp4" | "m4v" | "mov" | "webm" | "avi" | "ts" | "m2ts"
        )
    })
}

struct Video {
    index: usize,
    number: Option<f64>,
    explicit: bool,
}

impl Patterns {
    fn number(&self, stem: &str) -> Option<(f64, bool)> {
        self.numbers.iter().enumerate().find_map(|(i, pattern)| {
            pattern.captures_iter(stem).find_map(|capture| {
                let value = episode_number(capture.get(1)?.as_str())?;
                (i < 2 || value < 1900.0).then_some((value, i < 2))
            })
        })
    }

    fn video(&self, index: usize, path: &str, length: u64) -> Option<Video> {
        let name = path.rsplit(['/', '\\']).next()?;
        let (stem, _) = name.rsplit_once('.')?;
        if length == 0 || !is_video(name) || self.extra.is_match(path) {
            return None;
        }
        let number = self.number(stem);
        Some(Video {
            index,
            number: number.map(|(value, _)| value),
            explicit: number.is_some_and(|(_, explicit)| explicit),
        })
    }
}

fn video_files<'a>(files: impl Iterator<Item = (&'a str, u64)>) -> Result<Vec<Video>, String> {
    let patterns = PATTERNS.as_ref().map_err(|error| error.to_string())?;
    Ok(files
        .enumerate()
        .filter_map(|(index, (path, length))| patterns.video(index, path, length))
        .collect())
}

pub(super) fn pack_episodes(files: &[(String, u64)]) -> Result<Vec<u32>, String> {
    let videos = video_files(files.iter().map(|(name, len)| (name.as_str(), *len)))?;
    if videos.len() < 2 {
        return Ok(Vec::new());
    }
    Ok(unique_episodes(videos))
}

fn unique_episodes(videos: Vec<Video>) -> Vec<u32> {
    let mut counts = BTreeMap::new();
    for number in videos.into_iter().filter_map(|video| video.number) {
        if number.fract() == 0.0 && (1.0..=9999.0).contains(&number) {
            *counts.entry(number as u32).or_insert(0) += 1;
        }
    }
    counts
        .into_iter()
        .filter_map(|(n, count)| (count == 1).then_some(n))
        .collect()
}

pub(super) fn select_file<'a>(
    files: impl Iterator<Item = (&'a str, u64)>,
    episode: &str,
) -> Result<usize, String> {
    let videos = video_files(files)?;
    match videos.as_slice() {
        [] => Err("This torrent does not contain a supported episode video.".into()),
        [video] => single_episode(video, episode),
        pack => select_from_pack(pack, episode),
    }
}

fn single_episode(video: &Video, episode: &str) -> Result<usize, String> {
    if let (true, Some(actual), Some(requested)) =
        (video.explicit, video.number, episode_number(episode))
    {
        if actual != requested {
            return Err(format!("The file does not match episode {episode}."));
        }
    }
    Ok(video.index)
}

fn select_from_pack(pack: &[Video], episode: &str) -> Result<usize, String> {
    let requested = episode_number(episode)
        .ok_or_else(|| "This season pack needs a numeric episode number.".to_string())?;
    let mut matching = pack.iter().filter(|video| video.number == Some(requested));
    let selected = matching.next().ok_or_else(|| {
        format!("Episode {episode} could not be located in the files of this torrent.")
    })?;
    if matching.next().is_some() {
        return Err(format!(
            "More than one file matches episode {episode} in this torrent."
        ));
    }
    Ok(selected.index)
}

#[cfg(test)]
mod tests;
