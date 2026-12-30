use scraper::Html;
use serde_json::{Map, Value};

use super::{
    anilist::{has_series_prequel, validate_anilist_id},
    CatalogState,
};

const FIELDS: &[(&str, &str)] = &[
    ("id", "metadata_id"),
    ("idMal", "mal_id"),
    ("trailer", "trailer"),
    ("bannerImage", "banner_image_url"),
    ("genres", "genres"),
    ("season", "season"),
    ("seasonYear", "year"),
    ("startDate", "start_date"),
    ("endDate", "end_date"),
    ("format", "format"),
    ("status", "status"),
    ("episodes", "episode_count"),
    ("duration", "duration"),
    ("averageScore", "average_score"),
    ("popularity", "popularity"),
    ("source", "source"),
    ("countryOfOrigin", "country_of_origin"),
    ("tags", "tags"),
    ("studios", "studios"),
    ("nextAiringEpisode", "next_airing_episode"),
    ("streamingEpisodes", "streaming_episodes"),
    ("siteUrl", "metadata_url"),
    ("relations", "relations"),
];
const TITLES: [&str; 4] = [
    "/title/english",
    "/title/userPreferred",
    "/title/romaji",
    "/title/native",
];

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum MetadataRequest {
    Skip,
    Id(i64),
    Title,
}

impl MetadataRequest {
    pub(crate) fn new(include: bool, anilist_id: Option<i64>) -> Result<Self, String> {
        if let Some(id) = anilist_id {
            validate_anilist_id(id)?;
        }
        Ok(match (include, anilist_id) {
            (false, _) => Self::Skip,
            (true, Some(id)) => Self::Id(id),
            (true, None) => Self::Title,
        })
    }
}

impl CatalogState {
    pub(crate) async fn show_metadata(
        &self,
        request: MetadataRequest,
        title: &str,
    ) -> Option<Value> {
        match request {
            MetadataRequest::Skip => None,
            MetadataRequest::Id(id) => self.anilist.metadata_by_id(id).await.ok()?,
            MetadataRequest::Title => self.anilist.metadata_by_title(title).await.ok()?,
        }
    }
}

pub(crate) fn merge_metadata(show: &mut Map<String, Value>, metadata: &Value) {
    apply_overrides(show, metadata);
    for &(source, target) in FIELDS {
        if let Some(value) = metadata.get(source).filter(|value| !value.is_null()) {
            show.insert(target.into(), value.clone());
        }
    }
    let prequel = has_series_prequel(metadata);
    show.insert("has_series_prequel".into(), prequel.into());
    show.insert("metadata_source".into(), "AniList".into());
}

fn apply_overrides(show: &mut Map<String, Value>, metadata: &Value) {
    let text = |path: &str| metadata.pointer(path).and_then(Value::as_str);
    if let Some(title) = TITLES.into_iter().find_map(text) {
        show.insert("title".into(), title.into());
    }
    if let Some(synopsis) = text("/description").and_then(plain_text) {
        show.insert("synopsis".into(), synopsis.into());
    }
    let covers = ["/coverImage/extraLarge", "/coverImage/large"];
    if let Some(cover) = covers.into_iter().find_map(text) {
        show.insert("image_url".into(), cover.into());
    }
}

fn plain_text(html: &str) -> Option<String> {
    let text = joined_text(Html::parse_fragment(html).root_element());
    (!text.is_empty()).then_some(text)
}

fn joined_text(element: scraper::ElementRef<'_>) -> String {
    let text = element.text().collect::<Vec<_>>().join(" ");
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}
