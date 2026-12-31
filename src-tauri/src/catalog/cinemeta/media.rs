use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::{json, Value};

use crate::catalog::{days_in_month, nonempty, CatalogCoverImage, CatalogMedia, CatalogTitle};

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Meta {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    name: String,
    description: Option<String>,
    poster: Option<String>,
    background: Option<String>,
    genres: Option<Vec<String>>,
    imdb_rating: Option<String>,
    runtime: Option<String>,
    released: Option<String>,
    release_info: Option<String>,
    trailer_streams: Option<Vec<Trailer>>,
    videos: Option<Vec<Video>>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Trailer {
    yt_id: String,
}

#[derive(Clone, Deserialize)]
struct Video {
    season: i64,
    episode: Option<i64>,
    number: Option<i64>,
    released: Option<String>,
}

impl Video {
    fn number(&self) -> i64 {
        self.episode.or(self.number).unwrap_or(0)
    }

    fn airs_at(&self) -> Option<i64> {
        unix_time(self.released.as_deref()?)
    }
}

impl Meta {
    fn year(&self) -> Option<i32> {
        let released = self.released.as_deref();
        let text = self.release_info.as_deref().or(released)?;
        text.get(..4)?.parse().ok()
    }

    fn trailer(&self) -> Option<Value> {
        let id = &self.trailer_streams.as_ref()?.first()?.yt_id;
        let valid = |byte: u8| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_');
        let known = id.len() == 11 && id.bytes().all(valid);
        known.then(|| json!({ "id": id, "site": "youtube" }))
    }

    fn cover(&self) -> Option<CatalogCoverImage> {
        let small = nonempty(self.poster.clone())?;
        Some(CatalogCoverImage {
            extra_large: Some(small.replace("/poster/small/", "/poster/medium/")),
            large: Some(small),
            color: None,
        })
    }

    fn media(&self) -> CatalogMedia {
        CatalogMedia {
            id: self.id[2..].parse().unwrap_or(0),
            page: Some(format!("imdb-{}", self.id)),
            description: nonempty(self.description.as_deref().map(plain)),
            trailer: self.trailer(),
            cover_image: self.cover(),
            banner_image: nonempty(self.background.clone()),
            genres: self.genres.clone(),
            duration: self.runtime.as_deref().and_then(minutes),
            average_score: self.imdb_rating.as_deref().and_then(score),
            site_url: Some(format!("https://www.imdb.com/title/{}/", self.id)),
            ..CatalogMedia::default()
        }
    }
}

fn plain(value: &str) -> String {
    let decoded = quick_xml::escape::unescape(value);
    decoded.map_or_else(|_| value.to_owned(), |text| text.into_owned())
}

fn titles(name: String, search: String) -> CatalogTitle {
    CatalogTitle {
        romaji: Some(search),
        english: Some(name.clone()),
        native: None,
        user_preferred: Some(name),
    }
}

fn valid(media: CatalogMedia) -> Option<CatalogMedia> {
    media.validate("Cinemeta").ok().map(|()| media)
}

pub(super) fn listing(meta: Meta, now: i64) -> Option<CatalogMedia> {
    if meta.kind == "movie" {
        return movie(meta, now);
    }
    let name = plain(&meta.name);
    valid(CatalogMedia {
        title: titles(name.clone(), name),
        format: Some("TV".into()),
        season_year: meta.year(),
        ..meta.media()
    })
}

pub(super) fn movie(meta: Meta, now: i64) -> Option<CatalogMedia> {
    let name = plain(&meta.name);
    let dated = meta.year().map(|year| format!("{name} {year}"));
    let released = meta.released.as_deref();
    let released_at = released.and_then(unix_time);
    valid(CatalogMedia {
        title: titles(name.clone(), dated.unwrap_or(name)),
        format: Some("MOVIE".into()),
        episodes: Some(1),
        season_year: meta.year(),
        start_date: released.and_then(date_json),
        status: status(released_at.as_slice(), now),
        ..meta.media()
    })
}

pub(super) fn seasons(meta: Meta, now: i64) -> Vec<CatalogMedia> {
    let mut episodes: BTreeMap<i64, Vec<&Video>> = BTreeMap::new();
    for video in meta.videos.iter().flatten() {
        if (1..=9999).contains(&video.season) && video.number() > 0 {
            episodes.entry(video.season).or_default().push(video);
        }
    }
    if episodes.is_empty() {
        episodes.insert(1, Vec::new());
    }
    let single = episodes.len() == 1;
    let build = |(number, videos)| Season::new(number, videos, single).media(&meta, now);
    episodes.into_iter().filter_map(build).collect()
}

struct Season<'a> {
    number: i64,
    videos: Vec<&'a Video>,
    single: bool,
}

impl<'a> Season<'a> {
    fn new(number: i64, mut videos: Vec<&'a Video>, single: bool) -> Self {
        videos.sort_by_key(|video| video.number());
        Self {
            number,
            videos,
            single,
        }
    }

    fn media(&self, meta: &Meta, now: i64) -> Option<CatalogMedia> {
        valid(CatalogMedia {
            page: Some(format!("imdb-{}-s{}", meta.id, self.number)),
            title: self.title(meta),
            synonyms: self.synonyms(meta),
            format: Some("TV".into()),
            season_year: self.year(meta),
            ..self.broadcast(meta, now)
        })
    }

    fn broadcast(&self, meta: &Meta, now: i64) -> CatalogMedia {
        let videos = self.videos.iter();
        let aired: Vec<_> = videos.filter_map(|item| item.airs_at()).collect();
        let status = status(&aired, now);
        CatalogMedia {
            episodes: self.videos.last().map(|video| video.number()),
            end_date: self.end_date(status.as_deref()),
            next_airing_episode: self.next(now),
            status,
            ..meta.media()
        }
    }

    fn title(&self, meta: &Meta) -> CatalogTitle {
        let name = plain(&meta.name);
        let number = self.number;
        let search = format!("{name} S{number:02}");
        let label = format!("{name} Season {number}");
        titles(if self.single { name } else { label }, search)
    }

    fn synonyms(&self, meta: &Meta) -> Option<Vec<String>> {
        let name = plain(&meta.name);
        let number = self.number;
        let dated = meta.year();
        let dated = dated.map(|year| format!("{name} {year} Season {number}"));
        Some(
            dated
                .into_iter()
                .chain((number == 1).then_some(name))
                .collect(),
        )
    }

    fn year(&self, meta: &Meta) -> Option<i32> {
        meta.year().filter(|_| self.number == 1)
    }

    fn end_date(&self, status: Option<&str>) -> Option<Value> {
        let last = self.videos.last().filter(|_| status == Some("FINISHED"))?;
        date_json(last.released.as_deref()?)
    }

    fn next(&self, now: i64) -> Option<Value> {
        let upcoming = |video: &&&Video| video.airs_at().is_some_and(|time| time > now);
        let video = self.videos.iter().find(upcoming)?;
        let airing_at = video.airs_at()?;
        Some(json!({
            "episode": video.number(),
            "airingAt": airing_at,
            "timeUntilAiring": airing_at - now
        }))
    }
}

fn status(times: &[i64], now: i64) -> Option<String> {
    let aired = times.iter().filter(|time| **time <= now).count();
    let status = match aired {
        _ if times.is_empty() => return None,
        0 => "NOT_YET_RELEASED",
        count if count == times.len() => "FINISHED",
        _ => "RELEASING",
    };
    Some(status.into())
}

fn minutes(value: &str) -> Option<i64> {
    let minutes = value.strip_suffix(" min")?.trim().parse().ok()?;
    (1..=24 * 60).contains(&minutes).then_some(minutes)
}

fn score(value: &str) -> Option<i64> {
    let score = value.parse::<f64>().ok()?;
    (score > 0.0 && score <= 10.0).then(|| (score * 10.0).round() as i64)
}

fn date(value: &str) -> Option<(i32, u32, u32)> {
    let mut parts = value.get(..10)?.splitn(3, '-');
    let year = parts.next()?.parse().ok()?;
    let month = parts.next()?.parse().ok()?;
    let day = parts.next()?.parse().ok()?;
    let valid = (1..=days_in_month(year, month)?).contains(&day);
    (valid && (1800..=2200).contains(&year)).then_some((year, month, day))
}

fn date_json(value: &str) -> Option<Value> {
    let (year, month, day) = date(value)?;
    Some(json!({ "year": year, "month": month, "day": day }))
}

pub(super) fn unix_time(value: &str) -> Option<i64> {
    let (year, month, day) = date(value)?;
    let part = |from: usize| value.get(from..from + 2)?.parse::<i64>().ok();
    let (hour, minute) = (part(11).unwrap_or(0), part(14).unwrap_or(0));
    let shifted = i64::from(year) - i64::from(month <= 2);
    let day_of_year = (153 * ((i64::from(month) + 9) % 12) + 2) / 5 + i64::from(day) - 1;
    let leap_days = shifted / 4 - shifted / 100 + shifted / 400;
    let days = shifted * 365 + leap_days + day_of_year - 719_468;
    Some(days * 86_400 + hour * 3_600 + minute * 60)
}
