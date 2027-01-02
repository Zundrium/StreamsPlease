use serde::{Deserialize, Serialize};

use crate::room::is_text;

const MAIN_PROFILE: &str = "main";
const MAX_PROFILE_NAME: usize = 40;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ActiveProfile {
    pub id: String,
    pub name: String,
}

pub fn is_profile_id(id: &str) -> bool {
    let token = |byte: u8| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte);
    id == MAIN_PROFILE || (id.len() == 32 && id.bytes().all(token))
}

impl ActiveProfile {
    fn is_valid(&self) -> bool {
        is_profile_id(&self.id)
            && self.name.chars().count() <= MAX_PROFILE_NAME
            && is_text(&self.name, MAX_PROFILE_NAME * 2)
    }

    pub(super) fn validate_optional(profile: &Option<Self>) -> Result<(), String> {
        if profile.iter().all(Self::is_valid) {
            Ok(())
        } else {
            Err("The library profile is invalid.".into())
        }
    }

    pub(super) fn is_main(profile: &Option<Self>) -> bool {
        profile.iter().all(|profile| profile.id == MAIN_PROFILE)
    }
}
