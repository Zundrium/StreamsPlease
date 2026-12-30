use super::{
    mal_details_url, mal_is_safe, normalize_mal_anime, parse_mal_anime, MalAnime, MyAnimeListClient,
};
use crate::catalog::{
    mapping::ResultKind, push_skipped_items_warning, recommendations, CatalogMedia, CatalogResults,
};

const LABEL: &str = "MyAnimeList";

impl MyAnimeListClient {
    pub(super) async fn recommendation_details(
        &self,
        mut mapped: Vec<(i64, i64)>,
        count: usize,
        mut warnings: Vec<String>,
    ) -> CatalogResults {
        let missing = count - mapped.len();
        ResultKind::Recommendation.check(LABEL, missing, mapped.is_empty(), &mut warnings)?;
        recommendations::limit(LABEL, &mut mapped, &mut warnings);
        let details = self.load_details(mapped).await?;
        details.finish(warnings)
    }

    async fn load_details(&self, mapped: Vec<(i64, i64)>) -> Result<Details, String> {
        let mut details = Details::default();
        for (mal_id, anilist_id) in mapped {
            let url = mal_details_url(&self.api_base, mal_id)?;
            let payload = self.http.get_json(url).await;
            match payload.and_then(|data| parse_mal_anime(data, mal_id)) {
                Ok(anime) => details.add(anime, anilist_id),
                Err(error) => details.failures.push(error),
            }
        }
        Ok(details)
    }
}

#[derive(Default)]
struct Details {
    items: Vec<CatalogMedia>,
    adult: usize,
    skipped: usize,
    failures: Vec<String>,
}

impl Details {
    fn add(&mut self, anime: MalAnime, id: i64) {
        if !mal_is_safe(&anime) {
            self.adult += 1;
            return;
        }
        match normalize_mal_anime(anime, id) {
            Ok(item) if item.validate(LABEL).is_ok() => self.items.push(item),
            _ => self.skipped += 1,
        }
    }

    fn finish(self, mut warnings: Vec<String>) -> CatalogResults {
        if self.adult > 0 {
            warnings.push(format!(
                "MyAnimeList returned {} recommendation(s) not marked safe for work; they were omitted.",
                self.adult
            ));
        }
        push_skipped_items_warning(&mut warnings, LABEL, self.skipped);
        self.report_failures(&mut warnings)?;
        Ok((self.items, warnings))
    }

    fn report_failures(&self, warnings: &mut Vec<String>) -> Result<(), String> {
        if let Some(first) = self.failures.first() {
            warnings.push(format!(
                "Details were unavailable for {} MyAnimeList recommendation(s); those items were omitted. First failure: {first}",
                self.failures.len()
            ));
            if self.items.is_empty() && self.adult == 0 {
                return Err(format!(
                    "MyAnimeList recommendation details were unavailable. {}",
                    warnings.join(" ")
                ));
            }
        }
        Ok(())
    }
}
