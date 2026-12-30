use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use super::{
    valid_identity_id, IdentityIndex, IdentityPair, ProviderId, StoredIdentityEntry,
    MAX_LEARNED_ENTRIES, MAX_SOURCE_ENTRIES,
};

impl IdentityPair {
    fn valid(&self) -> bool {
        valid_identity_id(self.anilist_id) && self.provider_id.valid()
    }

    fn canonical_key(&self) -> (i64, String) {
        (self.anilist_id, self.provider_id.provider.clone())
    }

    fn into_entry(self) -> Result<StoredIdentityEntry, String> {
        if !self.valid() {
            return Err("The identity mapping contains an invalid ID.".into());
        }
        let ProviderId { provider, id } = self.provider_id;
        Ok(StoredIdentityEntry {
            anilist_id: self.anilist_id,
            provider_ids: BTreeMap::from([(provider, id)]),
        })
    }
}

pub(super) fn pairs_from_entries(
    entries: &[StoredIdentityEntry],
) -> Result<Vec<IdentityPair>, String> {
    let mut pairs = Vec::new();
    for entry in entries {
        for (provider, id) in &entry.provider_ids {
            pairs.push(entry.pair(provider, *id)?);
        }
    }
    Ok(pairs)
}

impl StoredIdentityEntry {
    fn pair(&self, provider: &str, id: i64) -> Result<IdentityPair, String> {
        let provider_id = ProviderId {
            provider: provider.to_owned(),
            id,
        };
        let pair = IdentityPair {
            anilist_id: self.anilist_id,
            provider_id,
        };
        if !pair.valid() {
            return Err("The identity cache contains an invalid mapping.".into());
        }
        Ok(pair)
    }
}

pub(super) fn entries_from_pairs(
    pairs: impl IntoIterator<Item = IdentityPair>,
) -> Result<Vec<StoredIdentityEntry>, String> {
    let unique = pairs.into_iter().collect::<BTreeSet<_>>();
    unique.into_iter().map(IdentityPair::into_entry).collect()
}

#[derive(Default)]
struct MappingCounts {
    forward: HashMap<(i64, String), usize>,
    reverse: HashMap<ProviderId, usize>,
}

impl MappingCounts {
    fn count(unique: &HashSet<IdentityPair>) -> Self {
        let mut counts = Self::default();
        for pair in unique {
            *counts.forward.entry(pair.canonical_key()).or_default() += 1;
            *counts.reverse.entry(pair.provider_id.clone()).or_default() += 1;
        }
        counts
    }

    fn unambiguous(&self, pair: &IdentityPair) -> bool {
        self.forward.get(&pair.canonical_key()) == Some(&1)
            && self.reverse.get(&pair.provider_id) == Some(&1)
    }
}

pub(super) fn build_index(pairs: Vec<IdentityPair>) -> Result<IdentityIndex, String> {
    if pairs.len() > MAX_SOURCE_ENTRIES + MAX_LEARNED_ENTRIES {
        return Err("The identity mapping exceeds its entry limit.".into());
    }
    let unique = pairs.into_iter().collect::<HashSet<_>>();
    let counts = MappingCounts::count(&unique);
    let mut index = IdentityIndex::default();
    for pair in unique {
        index.insert(pair, &counts);
    }
    Ok(index)
}

impl IdentityIndex {
    fn insert(&mut self, pair: IdentityPair, counts: &MappingCounts) {
        if !counts.unambiguous(&pair) {
            self.conflicts += 1;
            return;
        }
        self.provider_id_by_anilist_and_provider
            .insert(pair.canonical_key(), pair.provider_id.id);
        self.by_provider_id
            .insert(pair.provider_id, pair.anilist_id);
    }

    pub(super) fn anilist_ids(&self, ids: &HashSet<ProviderId>) -> HashMap<ProviderId, i64> {
        ids.iter()
            .filter_map(|id| Some((id.clone(), *self.by_provider_id.get(id)?)))
            .collect()
    }

    pub(super) fn provider_ids(&self, ids: &HashSet<i64>, provider: &str) -> HashMap<i64, i64> {
        let index = &self.provider_id_by_anilist_and_provider;
        ids.iter()
            .filter_map(|&id| {
                let provider_id = index.get(&(id, provider.to_owned()))?;
                Some((id, *provider_id))
            })
            .collect()
    }
}
