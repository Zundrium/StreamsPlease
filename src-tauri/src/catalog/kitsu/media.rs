use reqwest::Url;
use serde_json::{json, Value};

use super::{KitsuAnime, KitsuAttributes, KitsuDate, KitsuImageSet};
use crate::catalog::{
    days_in_month, nonempty, valid_catalog_id, valid_description, valid_https_url, valid_text,
    CatalogCoverImage, CatalogMedia, CatalogSeason, CatalogTitle,
};

fn parse_kitsu_id(value: &str) -> Result<i64, String> {
    const INVALID_ID: &str = "Kitsu returned an invalid anime ID.";
    if value.is_empty()
        || value.len() > 10
        || !value.bytes().all(|byte| byte.is_ascii_digit())
        || value.starts_with('0')
    {
        return Err(INVALID_ID.into());
    }
    value
        .parse::<i64>()
        .ok()
        .filter(|id| valid_catalog_id(*id))
        .ok_or_else(|| INVALID_ID.to_owned())
}

pub(super) fn validate_kitsu_anime(anime: &KitsuAnime) -> Result<i64, String> {
    let attributes = &anime.attributes;
    let id = parse_kitsu_id(&anime.id);
    if anime.resource_type != "anime"
        || id.is_err()
        || !attributes.valid_titles()
        || !attributes.valid_descriptions()
        || !attributes.valid_statistics()
        || !attributes.valid_schedule()
        || !attributes.valid_images()
    {
        return Err("Kitsu returned an invalid anime item.".into());
    }
    id
}

impl KitsuAttributes {
    fn valid_titles(&self) -> bool {
        valid_name(&self.slug)
            && valid_name(&self.canonical_title)
            && self.titles.len() <= 100
            && self
                .titles
                .iter()
                .all(|(locale, title)| valid_text(locale, 100) && valid_text(title, 500))
            && self.abbreviated_titles.len() <= 100
            && self
                .abbreviated_titles
                .iter()
                .all(|title| valid_text(title, 500))
    }

    fn valid_descriptions(&self) -> bool {
        self.description.as_deref().is_none_or(valid_description)
            && self.synopsis.as_deref().is_none_or(valid_description)
    }

    fn valid_statistics(&self) -> bool {
        (0..=i64::from(i32::MAX)).contains(&self.user_count)
            && self
                .average_rating
                .as_deref()
                .is_none_or(|value| kitsu_score(value).is_some())
            && self
                .episode_count
                .is_none_or(|value| (0..=100_000).contains(&value))
            && self
                .episode_length
                .is_none_or(|value| (0..=24 * 60).contains(&value))
    }

    fn valid_schedule(&self) -> bool {
        kitsu_format(&self.subtype).is_some()
            && kitsu_status(&self.status).is_some()
            && [self.start_date.as_deref(), self.end_date.as_deref()]
                .into_iter()
                .flatten()
                .all(|date| parse_kitsu_date(date).is_some())
    }

    fn valid_images(&self) -> bool {
        self.poster_image.as_ref().is_none_or(valid_kitsu_images)
            && self.cover_image.as_ref().is_none_or(valid_kitsu_images)
            && self
                .youtube_video_id
                .as_deref()
                .is_none_or(|id| id.is_empty() || valid_youtube_id(id))
    }
}

fn valid_name(value: &str) -> bool {
    !value.trim().is_empty() && valid_text(value, 500)
}

fn valid_youtube_id(value: &str) -> bool {
    (6..=32).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn valid_kitsu_images(image: &KitsuImageSet) -> bool {
    [
        image.tiny.as_deref(),
        image.small.as_deref(),
        image.medium.as_deref(),
        image.large.as_deref(),
        image.original.as_deref(),
    ]
    .into_iter()
    .flatten()
    .all(valid_https_url)
}

fn kitsu_score(value: &str) -> Option<i64> {
    if value.len() > 10 || value.chars().any(char::is_control) {
        return None;
    }
    let score = value.parse::<f64>().ok()?;
    (score.is_finite() && (0.0..=100.0).contains(&score)).then(|| score.round() as i64)
}

fn kitsu_format(value: &str) -> Option<&'static str> {
    match value {
        "TV" => Some("TV"),
        "ONA" => Some("ONA"),
        "OVA" => Some("OVA"),
        "movie" => Some("MOVIE"),
        "special" => Some("SPECIAL"),
        "music" => Some("MUSIC"),
        _ => None,
    }
}

fn kitsu_status(value: &str) -> Option<&'static str> {
    match value {
        "finished" => Some("FINISHED"),
        "current" => Some("RELEASING"),
        "upcoming" | "unreleased" | "tba" => Some("NOT_YET_RELEASED"),
        _ => None,
    }
}

pub(super) fn parse_kitsu_date(value: &str) -> Option<KitsuDate> {
    if value.len() != 10
        || value.as_bytes().get(4) != Some(&b'-')
        || value.as_bytes().get(7) != Some(&b'-')
    {
        return None;
    }
    let year = value.get(0..4)?.parse::<i32>().ok()?;
    let month = value.get(5..7)?.parse::<u32>().ok()?;
    let day = value.get(8..10)?.parse::<u32>().ok()?;
    if !(1900..=2200).contains(&year) || !(1..=days_in_month(year, month)?).contains(&day) {
        return None;
    }
    Some(KitsuDate { year, month, day })
}

pub(super) fn kitsu_season(date: KitsuDate) -> Option<(CatalogSeason, i32)> {
    let (season, year) = match date.month {
        12 => (CatalogSeason::Winter, date.year.checked_add(1)?),
        1 | 2 => (CatalogSeason::Winter, date.year),
        3..=5 => (CatalogSeason::Spring, date.year),
        6..=8 => (CatalogSeason::Summer, date.year),
        9..=11 => (CatalogSeason::Fall, date.year),
        _ => return None,
    };
    Some((season, year))
}

pub(super) fn matches_requested_season(
    anime: &KitsuAnime,
    season: CatalogSeason,
    year: i32,
) -> bool {
    matches!(kitsu_format(&anime.attributes.subtype), Some("TV" | "ONA"))
        && anime
            .attributes
            .start_date
            .as_deref()
            .and_then(parse_kitsu_date)
            .and_then(kitsu_season)
            == Some((season, year))
}

fn kitsu_date_json(date: KitsuDate) -> Value {
    json!({ "year": date.year, "month": date.month, "day": date.day })
}

pub(super) fn normalize_kitsu_anime(
    anime: KitsuAnime,
    anilist_id: i64,
) -> Result<CatalogMedia, String> {
    parse_kitsu_id(&anime.id)?;
    anime.attributes.into_media(anilist_id)
}

impl KitsuAttributes {
    fn into_media(mut self, anilist_id: i64) -> Result<CatalogMedia, String> {
        let mut media = self.broadcast_info(anilist_id);
        media.title = self.take_title();
        media.site_url = Some(kitsu_site_url(&self.slug)?);
        let titles = self.abbreviated_titles;
        media.synonyms = (!titles.is_empty()).then_some(titles);
        media.description = nonempty(self.description).or_else(|| nonempty(self.synopsis));
        media.cover_image = self.poster_image.and_then(kitsu_poster);
        media.banner_image = self.cover_image.and_then(kitsu_banner);
        media.trailer = nonempty(self.youtube_video_id).map(youtube_trailer);
        Ok(media)
    }
}

fn youtube_trailer(id: String) -> Value {
    json!({ "id": id, "site": "youtube" })
}

impl KitsuAttributes {
    fn take_title(&mut self) -> CatalogTitle {
        CatalogTitle {
            romaji: nonempty(self.titles.remove("en_jp")),
            english: nonempty(self.titles.remove("en")),
            native: nonempty(self.titles.remove("ja_jp")),
            user_preferred: Some(std::mem::take(&mut self.canonical_title)),
        }
    }

    fn set_dates(&self, media: &mut CatalogMedia) {
        let start = self.start_date.as_deref().and_then(parse_kitsu_date);
        let end = self.end_date.as_deref().and_then(parse_kitsu_date);
        media.set_season(start.and_then(kitsu_season));
        media.start_date = start.map(kitsu_date_json);
        media.end_date = end.map(kitsu_date_json);
    }

    fn broadcast_info(&self, anilist_id: i64) -> CatalogMedia {
        let mut media = CatalogMedia::default();
        media.id = anilist_id;
        self.set_dates(&mut media);
        media.format = kitsu_format(&self.subtype).map(str::to_owned);
        media.status = kitsu_status(&self.status).map(str::to_owned);
        media.episodes = self.episode_count.filter(|value| *value > 0);
        media.duration = self.episode_length.filter(|value| *value > 0);
        media.average_score = self.average_rating.as_deref().and_then(kitsu_score);
        media.popularity = Some(self.user_count);
        media
    }
}

fn kitsu_poster(image: KitsuImageSet) -> Option<CatalogCoverImage> {
    let extra_large = image.large.or(image.original);
    let large = image.medium.or(image.small).or(image.tiny);
    (extra_large.is_some() || large.is_some()).then_some(CatalogCoverImage {
        extra_large,
        large,
        color: None,
    })
}

fn kitsu_banner(image: KitsuImageSet) -> Option<String> {
    image
        .large
        .or(image.small)
        .or(image.original)
        .or(image.tiny)
}

fn kitsu_site_url(slug: &str) -> Result<String, String> {
    let mut url = Url::parse("https://kitsu.io/anime/")
        .map_err(|error| format!("The Kitsu site endpoint is invalid: {error}"))?;
    url.path_segments_mut()
        .map_err(|_| "The Kitsu site endpoint cannot contain path segments.".to_string())?
        .pop_if_empty()
        .push(slug);
    Ok(url.to_string())
}
