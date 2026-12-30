use super::*;

fn profile(id: &str) -> serde_json::Value {
    serde_json::json!({
        "format": "streamsplease-profile",
        "version": 1,
        "id": id,
        "library": [],
        "ratings": [],
        "preferences": []
    })
}

#[test]
fn a_profile_needs_a_bounded_envelope() {
    let id = "0".repeat(32);
    let valid = profile(&id);
    assert_eq!(profile_id(&valid.to_string()).unwrap(), id);
    assert!(profile_id(&" ".repeat(LIMIT + 1)).is_err());
}

#[test]
fn invalid_profile_headers_are_rejected() {
    let valid = profile(&"0".repeat(32));
    for (key, value) in [
        ("format", serde_json::json!("streamsplease-library")),
        ("version", serde_json::json!(2)),
        ("id", serde_json::json!("../")),
        ("library", serde_json::json!(null)),
    ] {
        let mut bad = valid.clone();
        bad[key] = value;
        assert!(profile_id(&bad.to_string()).is_err());
    }
}

#[cfg(desktop)]
#[test]
fn a_stale_write_cannot_replace_another_devices_changes() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("profile.json");
    fs::write(&path, "edited elsewhere").unwrap();
    assert!(!storage::write_if_current(&path, &revision("old"), "new").unwrap());
    assert_eq!(fs::read_to_string(&path).unwrap(), "edited elsewhere");
    assert!(storage::write_if_current(&path, &revision("edited elsewhere"), "new").unwrap());
    assert_eq!(fs::read_to_string(&path).unwrap(), "new");
    fs::remove_file(&path).unwrap();
    assert!(storage::write_if_current(&path, &revision("new"), "lost").is_err());
}
