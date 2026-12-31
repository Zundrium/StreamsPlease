use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    nonempty, valid_catalog_id, valid_catalog_year, valid_description, valid_https_url, valid_text,
    CatalogSeason,
};
use crate::providers::is_slug;

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CatalogMedia {
    pub(crate) id: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) page: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) id_mal: Option<i64>,
    pub(crate) title: CatalogTitle,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) synonyms: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) trailer: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) cover_image: Option<CatalogCoverImage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) banner_image: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) genres: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) season: Option<CatalogSeason>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) season_year: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) start_date: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) end_date: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) format: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) episodes: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) duration: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) average_score: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) popularity: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) site_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) next_airing_episode: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) relations: Option<Value>,
}

impl CatalogMedia {
    pub(crate) fn from_anilist(value: Value) -> Result<Self, String> {
        let media: Self = serde_json::from_value(value)
            .map_err(|error| format!("AniList returned an invalid catalog item: {error}"))?;
        media.validate("AniList")?;
        Ok(media)
    }

    pub(crate) fn validate(&self, provider: &str) -> Result<(), String> {
        if !valid_catalog_id(self.id)
            || !self.id_mal.is_none_or(valid_catalog_id)
            || !self.page.as_deref().is_none_or(|page| is_slug(page, 160))
            || !self.valid_metadata()
            || !self.valid_numbers()
            || !self.valid_images_and_links()
        {
            return Err(format!("{provider} returned an invalid catalog item."));
        }
        Ok(())
    }

    fn valid_metadata(&self) -> bool {
        self.title.is_valid()
            && valid_list(self.synonyms.as_deref(), 500)
            && valid_list(self.genres.as_deref(), 100)
            && self.description.as_deref().is_none_or(valid_description)
            && self
                .format
                .as_deref()
                .is_none_or(|value| valid_text(value, 100))
            && self
                .status
                .as_deref()
                .is_none_or(|value| valid_text(value, 100))
    }

    fn valid_numbers(&self) -> bool {
        self.episodes
            .is_none_or(|value| (0..=100_000).contains(&value))
            && self
                .duration
                .is_none_or(|value| (1..=24 * 60).contains(&value))
            && self
                .average_score
                .is_none_or(|value| (0..=100).contains(&value))
            && self.popularity.is_none_or(|value| value >= 0)
            && self.season_year.is_none_or(valid_catalog_year)
    }

    fn valid_images_and_links(&self) -> bool {
        self.cover_image
            .as_ref()
            .is_none_or(CatalogCoverImage::is_valid)
            && self.banner_image.as_deref().is_none_or(valid_https_url)
            && self.site_url.as_deref().is_none_or(valid_https_url)
    }

    pub(super) fn set_season(&mut self, season: Option<(CatalogSeason, i32)>) {
        (self.season, self.season_year) =
            season.filter(|(_, year)| valid_catalog_year(*year)).unzip();
    }
}

fn valid_list(items: Option<&[String]>, max_len: usize) -> bool {
    items.is_none_or(|items| {
        items.len() <= 100 && items.iter().all(|item| valid_text(item, max_len))
    })
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CatalogTitle {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) romaji: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) english: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) native: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) user_preferred: Option<String>,
}

impl CatalogTitle {
    pub(super) fn from_romaji(
        title: String,
        english: Option<String>,
        native: Option<String>,
    ) -> Self {
        let english = nonempty(english);
        let preferred = english.as_ref().unwrap_or(&title).clone();
        Self {
            romaji: Some(title),
            english,
            native: nonempty(native),
            user_preferred: Some(preferred),
        }
    }

    fn is_valid(&self) -> bool {
        let values = [
            self.romaji.as_deref(),
            self.english.as_deref(),
            self.native.as_deref(),
            self.user_preferred.as_deref(),
        ];
        values.iter().flatten().all(|value| valid_text(value, 500))
            && values
                .iter()
                .flatten()
                .any(|value| !value.trim().is_empty())
    }
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CatalogCoverImage {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) extra_large: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) large: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) color: Option<String>,
}

impl CatalogCoverImage {
    fn is_valid(&self) -> bool {
        self.extra_large
            .as_ref()
            .is_none_or(|value| valid_https_url(value))
            && self
                .large
                .as_ref()
                .is_none_or(|value| valid_https_url(value))
            && self
                .color
                .as_ref()
                .is_none_or(|value| valid_text(value, 100))
    }
}
