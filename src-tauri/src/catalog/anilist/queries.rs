use serde_json::Value;

use super::matching::anilist_search_queries;

const METADATA_FRAGMENT: &str = r#"
    fragment Metadata on Media {
        id
        idMal
        title { romaji english native userPreferred }
        synonyms
        description(asHtml: false)
        trailer { id site thumbnail }
        coverImage { extraLarge large color }
        bannerImage
        genres
        season
        seasonYear
        startDate { year month day }
        endDate { year month day }
        format
        status
        episodes
        duration
        averageScore
        popularity
        source(version: 3)
        countryOfOrigin
        tags { id name rank isGeneralSpoiler isMediaSpoiler }
        studios(isMain: true) {
            nodes { id name isAnimationStudio siteUrl }
        }
        nextAiringEpisode { episode airingAt timeUntilAiring }
        streamingEpisodes { title thumbnail site }
        siteUrl
        relations {
            edges {
                relationType
                node {
                    id
                    idMal
                    type
                    format
                    status
                    episodes
                    season
                    seasonYear
                    startDate { year month day }
                    title { romaji english native userPreferred }
                    synonyms
                    coverImage { extraLarge large color }
                    siteUrl
                }
            }
        }
    }
"#;
const RECOMMENDATION_FRAGMENT: &str = r#"
    fragment RecommendationCard on Media {
        id
        idMal
        isAdult
        title { romaji english native userPreferred }
        synonyms
        coverImage { extraLarge large color }
        season
        seasonYear
        format
        status
        episodes
        averageScore
        popularity
        siteUrl
    }
"#;

const METADATA_BY_TITLE: &str = r#"
            query CatalogMetadataByTitle($exact: String!, $normalized: String!, $short: String!) {
                exact: Page(page: 1, perPage: 6) {
                    media(search: $exact, type: ANIME) { ...Metadata }
                }
                normalized: Page(page: 1, perPage: 6) {
                    media(search: $normalized, type: ANIME) { ...Metadata }
                }
                short: Page(page: 1, perPage: 6) {
                    media(search: $short, type: ANIME) { ...Metadata }
                }
            }
        "#;

const METADATA_BY_ID: &str = r#"
                query CatalogMetadataById($id: Int!) {
                    Media(id: $id, type: ANIME) { ...Metadata }
                }
            "#;

const SEASON: &str = r#"
            query CatalogSeason($season: MediaSeason!, $year: Int!) {
                page1: Page(page: 1, perPage: 50) { media(type: ANIME, season: $season, seasonYear: $year, format_in: [TV, TV_SHORT, ONA], isAdult: false, sort: [POPULARITY_DESC, START_DATE]) { ...SeasonCard } }
                page2: Page(page: 2, perPage: 50) { media(type: ANIME, season: $season, seasonYear: $year, format_in: [TV, TV_SHORT, ONA], isAdult: false, sort: [POPULARITY_DESC, START_DATE]) { ...SeasonCard } }
                page3: Page(page: 3, perPage: 50) { media(type: ANIME, season: $season, seasonYear: $year, format_in: [TV, TV_SHORT, ONA], isAdult: false, sort: [POPULARITY_DESC, START_DATE]) { ...SeasonCard } }
            }
            fragment SeasonCard on Media {
                id
                idMal
                title { romaji english native userPreferred }
                synonyms
                genres
                description(asHtml: false)
                coverImage { extraLarge large color }
                season
                seasonYear
                startDate { year month day }
                endDate { year month day }
                format
                status
                episodes
                averageScore
                popularity
                nextAiringEpisode { episode airingAt timeUntilAiring }
                relations {
                    edges {
                        relationType
                        node { id type format title { romaji english native userPreferred } }
                    }
                }
            }
        "#;

const SEARCH: &str = r#"
            query CatalogSearch($search: String!) {
                Page(page: 1, perPage: 10) {
                    media(search: $search, type: ANIME, isAdult: false) {
                        id
                        idMal
                        title { romaji english native userPreferred }
                        synonyms
                        coverImage { extraLarge large color }
                        season
                        seasonYear
                        endDate { year month day }
                        format
                        status
                        episodes
                    }
                }
            }
        "#;

const RECOMMENDATIONS: &str = r#"
                query CatalogRecommendations($ids: [Int!]!) {
                    Page(page: 1, perPage: 20) {
                        media(id_in: $ids, type: ANIME) {
                            id
                            recommendations(page: 1, perPage: 10, sort: [RATING_DESC, ID]) {
                                nodes {
                                    rating
                                    mediaRecommendation { ...RecommendationCard }
                                }
                            }
                        }
                    }
                }
            "#;

pub(super) fn metadata_by_title_request(title: &str) -> (String, Value) {
    let [exact, normalized, short] = anilist_search_queries(title);
    let query = [METADATA_BY_TITLE, METADATA_FRAGMENT].concat();
    (
        query,
        serde_json::json!({
            "exact": exact,
            "normalized": normalized,
            "short": short
        }),
    )
}

pub(super) fn metadata_by_id_request(id: i64) -> (String, Value) {
    (
        [METADATA_BY_ID, METADATA_FRAGMENT].concat(),
        serde_json::json!({ "id": id }),
    )
}

pub(super) fn season_request(season: &str, year: i32) -> (&'static str, Value) {
    (
        SEASON,
        serde_json::json!({ "season": season, "year": year }),
    )
}

pub(super) fn search_request(query: &str) -> (&'static str, Value) {
    (SEARCH, serde_json::json!({ "search": query.trim() }))
}

pub(super) fn recommendations_request(ids: &[i64]) -> (String, Value) {
    (
        [RECOMMENDATIONS, RECOMMENDATION_FRAGMENT].concat(),
        serde_json::json!({ "ids": ids }),
    )
}
