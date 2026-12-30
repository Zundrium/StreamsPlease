use serde_json::{json, Value};

use super::{JikanAnime, JikanImages, JikanRecommendationEntry, JikanTrailer};
use crate::catalog::{
    valid_catalog_id, valid_catalog_year, valid_description, valid_text, CatalogCoverImage,
    CatalogMedia, CatalogSeason, CatalogTitle,
};

pub(super) fn validate_jikan_anime(anime: &JikanAnime) -> Result<(), String> {
    if !valid_catalog_id(anime.mal_id)
        || !anime.valid_titles()
        || !anime.valid_statistics()
        || anime.genres.len() > 100
        || anime
            .genres
            .iter()
            .any(|genre| !valid_text(&genre.name, 100))
        || !anime.synopsis.as_deref().is_none_or(valid_description)
    {
        return Err("Jikan returned an invalid anime item.".into());
    }
    Ok(())
}

impl JikanAnime {
    fn valid_titles(&self) -> bool {
        let translated = [self.title_english.as_ref(), self.title_japanese.as_ref()];
        !self.title.trim().is_empty()
            && valid_text(&self.title, 500)
            && self.title_synonyms.len() <= 100
            && translated
                .into_iter()
                .flatten()
                .chain(&self.title_synonyms)
                .all(|title| valid_text(title, 500))
    }

    fn valid_statistics(&self) -> bool {
        self.episodes
            .is_none_or(|value| (1..=100_000).contains(&value))
            && self.members.is_none_or(|value| value >= 0)
            && self.score.is_none_or(|value| (0.0..=10.0).contains(&value))
    }
}

pub(super) fn matches_requested_season(
    anime: &JikanAnime,
    season: CatalogSeason,
    year: i32,
) -> bool {
    anime.season_context() == Some((season, year))
        && matches!(
            jikan_format(anime.media_type.as_deref()),
            Some("TV" | "TV_SHORT" | "ONA")
        )
}

fn parse_jikan_season(value: &str) -> Option<CatalogSeason> {
    match value.trim().to_ascii_lowercase().as_str() {
        "winter" => Some(CatalogSeason::Winter),
        "spring" => Some(CatalogSeason::Spring),
        "summer" => Some(CatalogSeason::Summer),
        "fall" => Some(CatalogSeason::Fall),
        _ => None,
    }
}

fn jikan_format(value: Option<&str>) -> Option<&'static str> {
    match value? {
        "TV" => Some("TV"),
        "TV_SHORT" | "TV Short" => Some("TV_SHORT"),
        "ONA" => Some("ONA"),
        "OVA" => Some("OVA"),
        "Movie" => Some("MOVIE"),
        "Special" | "TV Special" => Some("SPECIAL"),
        "Music" => Some("MUSIC"),
        _ => None,
    }
}

pub(super) fn normalize_jikan_recommendation(
    entry: JikanRecommendationEntry,
    anilist_id: i64,
) -> CatalogMedia {
    CatalogMedia {
        id: anilist_id,
        id_mal: Some(entry.mal_id),
        title: CatalogTitle::from_romaji(entry.title, None, None),
        cover_image: entry.images.cover(),
        site_url: entry.url,
        ..CatalogMedia::default()
    }
}

impl JikanImages {
    fn cover(self) -> Option<CatalogCoverImage> {
        let url = self.jpg.large_image_url.or(self.jpg.image_url)?;
        Some(CatalogCoverImage {
            large: Some(url),
            ..CatalogCoverImage::default()
        })
    }
}

impl JikanTrailer {
    fn into_json(self) -> Option<Value> {
        let id = self.youtube_id?;
        let thumbnail = self
            .images
            .maximum_image_url
            .or(self.images.large_image_url);
        Some(json!({ "id": id, "site": "youtube", "thumbnail": thumbnail }))
    }
}

fn jikan_status(value: Option<&str>) -> Option<String> {
    match value? {
        "Finished Airing" => Some("FINISHED".into()),
        "Currently Airing" => Some("RELEASING".into()),
        "Not yet aired" => Some("NOT_YET_RELEASED".into()),
        _ => None,
    }
}

pub(super) fn normalize_jikan_anime(
    anime: JikanAnime,
    anilist_id: i64,
) -> Result<CatalogMedia, String> {
    let mut media = anime.broadcast_info(anilist_id);
    media.title = CatalogTitle::from_romaji(anime.title, anime.title_english, anime.title_japanese);
    media.synonyms = (!anime.title_synonyms.is_empty()).then_some(anime.title_synonyms);
    media.description = anime.synopsis;
    media.trailer = anime.trailer.into_json();
    media.cover_image = anime.images.cover();
    media.genres = (!anime.genres.is_empty())
        .then(|| anime.genres.into_iter().map(|genre| genre.name).collect());
    media.site_url = anime.url;
    Ok(media)
}

impl JikanAnime {
    fn season_context(&self) -> Option<(CatalogSeason, i32)> {
        self.season
            .as_deref()
            .and_then(parse_jikan_season)
            .zip(self.year)
    }

    fn broadcast_info(&self, anilist_id: i64) -> CatalogMedia {
        let mut media = CatalogMedia::default();
        media.id = anilist_id;
        media.id_mal = Some(self.mal_id);
        media.set_season(self.season_context());
        media.start_date = self.aired.from.as_deref().and_then(jikan_date);
        media.end_date = self.aired.to.as_deref().and_then(jikan_date);
        media.format = jikan_format(self.media_type.as_deref()).map(str::to_owned);
        media.status = jikan_status(self.status.as_deref());
        media.episodes = self.episodes;
        media.average_score = self.score.map(|score| (score * 10.0).round() as i64);
        media.popularity = self.members;
        media
    }
}

fn jikan_date(value: &str) -> Option<Value> {
    let date = value.get(..10)?;
    let mut parts = date.split('-');
    let year = parts.next()?.parse::<i32>().ok()?;
    let month = parts.next()?.parse::<u32>().ok()?;
    let day = parts.next()?.parse::<u32>().ok()?;
    if parts.next().is_some()
        || !valid_catalog_year(year)
        || !(1..=12).contains(&month)
        || !(1..=31).contains(&day)
    {
        return None;
    }
    Some(json!({ "year": year, "month": month, "day": day }))
}
