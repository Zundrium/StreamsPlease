use super::{MalAlternativeTitles, MalAnime, MalPicture, MalStartSeason};
use crate::catalog::{
    days_in_month, nonempty, valid_description, valid_https_url, valid_text, CatalogCoverImage,
    CatalogMedia, CatalogSeason, CatalogTitle,
};
use reqwest::Url;
use serde_json::{json, Value};

pub(super) fn validate_mal_identity(anime: &MalAnime) -> Result<(), String> {
    if anime.id <= 0
        || anime.id > i64::from(i32::MAX)
        || anime.title.trim().is_empty()
        || !valid_text(&anime.title, 500)
        || anime
            .main_picture
            .as_ref()
            .is_some_and(|picture| !valid_mal_picture(picture))
    {
        return Err("MyAnimeList returned an invalid anime item.".into());
    }
    Ok(())
}

pub(super) fn validate_mal_anime(anime: &MalAnime) -> Result<(), String> {
    validate_mal_identity(anime)?;
    if !anime
        .alternative_titles
        .as_ref()
        .is_none_or(MalAlternativeTitles::valid)
        || !anime.valid_text_fields()
        || !anime.valid_statistics()
        || !anime.valid_dates()
    {
        return Err("MyAnimeList returned an invalid anime item.".into());
    }
    Ok(())
}

impl MalAlternativeTitles {
    fn valid(&self) -> bool {
        self.synonyms.len() <= 100
            && self
                .synonyms
                .iter()
                .chain(self.en.iter())
                .chain(self.ja.iter())
                .all(|title| valid_text(title, 500))
    }
}

impl MalAnime {
    fn valid_text_fields(&self) -> bool {
        self.synopsis.as_deref().is_none_or(valid_description)
            && valid_label(self.nsfw.as_deref(), 32)
            && valid_label(self.media_type.as_deref(), 32)
            && valid_label(self.status.as_deref(), 64)
            && self.genres.len() <= 100
            && self
                .genres
                .iter()
                .all(|genre| genre.id > 0 && valid_text(&genre.name, 100))
    }

    fn valid_statistics(&self) -> bool {
        self.mean.is_none_or(|value| (0.0..=10.0).contains(&value))
            && self.num_list_users.is_none_or(|value| value >= 0)
            && self
                .num_episodes
                .is_none_or(|value| (0..=100_000).contains(&value))
            && self
                .average_episode_duration
                .is_none_or(|value| (0..=86_400).contains(&value))
    }

    fn valid_dates(&self) -> bool {
        self.start_season
            .as_ref()
            .is_none_or(|season| mal_start_season(season).is_some())
            && [self.start_date.as_deref(), self.end_date.as_deref()]
                .into_iter()
                .flatten()
                .all(|date| parse_mal_date(date).is_some())
    }
}

fn valid_label(value: Option<&str>, max: usize) -> bool {
    value.is_none_or(|value| valid_text(value, max))
}

fn valid_mal_picture(picture: &MalPicture) -> bool {
    [picture.medium.as_deref(), picture.large.as_deref()]
        .into_iter()
        .flatten()
        .all(valid_https_url)
}

pub(super) fn mal_is_safe(anime: &MalAnime) -> bool {
    anime.nsfw.as_deref() == Some("white")
}

pub(super) fn matches_requested_season(anime: &MalAnime, season: CatalogSeason, year: i32) -> bool {
    anime.start_season.as_ref().and_then(mal_start_season) == Some((season, year))
        && matches!(mal_format(anime.media_type.as_deref()), Some("TV" | "ONA"))
}

pub(super) fn mal_start_season(value: &MalStartSeason) -> Option<(CatalogSeason, i32)> {
    if !(1900..=2200).contains(&value.year) {
        return None;
    }
    let season = match value.season.as_str() {
        "winter" => CatalogSeason::Winter,
        "spring" => CatalogSeason::Spring,
        "summer" => CatalogSeason::Summer,
        "fall" => CatalogSeason::Fall,
        _ => return None,
    };
    Some((season, value.year))
}

fn mal_format(value: Option<&str>) -> Option<&'static str> {
    match value? {
        "tv" => Some("TV"),
        "ona" => Some("ONA"),
        "ova" => Some("OVA"),
        "movie" => Some("MOVIE"),
        "special" => Some("SPECIAL"),
        "music" => Some("MUSIC"),
        _ => None,
    }
}

fn mal_status(value: Option<&str>) -> Option<&'static str> {
    match value? {
        "finished_airing" => Some("FINISHED"),
        "currently_airing" => Some("RELEASING"),
        "not_yet_aired" => Some("NOT_YET_RELEASED"),
        _ => None,
    }
}

pub(super) fn parse_mal_date(value: &str) -> Option<Value> {
    if !(4..=10).contains(&value.len()) || !value.is_ascii() {
        return None;
    }
    let parts: Vec<_> = value.split('-').collect();
    let year = parse_mal_year(&parts)?;
    let month = date_component(parts.get(1), 12)?;
    let limit = month
        .and_then(|m| days_in_month(year, m))
        .unwrap_or_default();
    let day = date_component(parts.get(2), limit)?;
    Some(json!({ "year": year, "month": month, "day": day }))
}

fn parse_mal_year(parts: &[&str]) -> Option<i32> {
    let year = parts.first()?.parse::<i32>().ok()?;
    (parts.len() <= 3 && parts[0].len() == 4 && (1900..=2200).contains(&year)).then_some(year)
}

fn date_component(part: Option<&&str>, limit: u32) -> Option<Option<u32>> {
    let Some(part) = part else {
        return Some(None);
    };
    let value = part.parse::<u32>().ok()?;
    (part.len() == 2 && (1..=limit).contains(&value)).then_some(Some(value))
}

pub(super) fn normalize_mal_anime(
    anime: MalAnime,
    anilist_id: i64,
) -> Result<CatalogMedia, String> {
    let mut media = anime.broadcast_info(anilist_id);
    let titles = anime.alternative_titles.unwrap_or_default();
    media.title = CatalogTitle::from_romaji(anime.title, titles.en, titles.ja);
    media.synonyms = nonempty_synonyms(titles.synonyms);
    media.description = nonempty(anime.synopsis);
    media.cover_image = anime.main_picture.and_then(MalPicture::cover);
    media.genres = (!anime.genres.is_empty())
        .then(|| anime.genres.into_iter().map(|genre| genre.name).collect());
    media.site_url = Some(mal_site_url(anime.id)?);
    Ok(media)
}

fn nonempty_synonyms(mut titles: Vec<String>) -> Option<Vec<String>> {
    titles.retain(|title| !title.trim().is_empty());
    (!titles.is_empty()).then_some(titles)
}

impl MalPicture {
    fn cover(self) -> Option<CatalogCoverImage> {
        (self.medium.is_some() || self.large.is_some()).then_some(CatalogCoverImage {
            extra_large: self.large,
            large: self.medium,
            color: None,
        })
    }
}

impl MalAnime {
    fn broadcast_info(&self, anilist_id: i64) -> CatalogMedia {
        let mut media = CatalogMedia::default();
        media.id = anilist_id;
        media.id_mal = Some(self.id);
        media.set_season(self.start_season.as_ref().and_then(mal_start_season));
        media.start_date = self.start_date.as_deref().and_then(parse_mal_date);
        media.end_date = self.end_date.as_deref().and_then(parse_mal_date);
        media.format = mal_format(self.media_type.as_deref()).map(str::to_owned);
        media.status = mal_status(self.status.as_deref()).map(str::to_owned);
        media.episodes = self.num_episodes.filter(|value| *value > 0);
        media.duration = self.duration_minutes();
        media.average_score = self.average_score();
        media.popularity = self.num_list_users;
        media
    }

    fn duration_minutes(&self) -> Option<i64> {
        self.average_episode_duration
            .filter(|value| *value > 0)
            .map(|seconds| ((seconds + 30) / 60).clamp(1, 24 * 60))
    }

    fn average_score(&self) -> Option<i64> {
        self.mean
            .filter(|mean| mean.is_finite())
            .map(|mean| (mean * 10.0).round().clamp(0.0, 100.0) as i64)
    }
}

fn mal_site_url(mal_id: i64) -> Result<String, String> {
    let mut url = Url::parse("https://myanimelist.net/anime/")
        .map_err(|error| format!("The MyAnimeList site endpoint is invalid: {error}"))?;
    url.path_segments_mut()
        .map_err(|_| "The MyAnimeList site endpoint cannot contain path segments.".to_string())?
        .pop_if_empty()
        .push(&mal_id.to_string());
    Ok(url.to_string())
}
