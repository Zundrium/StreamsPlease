use std::path::PathBuf;

use super::{json_file_path, read_library_source, validate_library_export, write_export};

#[test]
fn accepts_library_export_envelopes_with_and_without_entries() {
    assert!(validate_library_export(
        r#"{"format":"streamsplease-library","version":1,"entries":[]}"#
    )
    .is_ok());
    assert!(validate_library_export(
        r#"{"format":"streamsplease-library","version":1,"entries":[{"anilistId":1,"archiveId":2,"slug":"example-show","following":true,"watchedEpisodes":["01"],"addedAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z"}]}"#
    )
    .is_ok());
}

#[test]
fn rejects_incomplete_malformed_and_unsupported_library_exports() {
    assert!(validate_library_export(r#"{"version":1,"entries":[]}"#).is_err());
    assert!(validate_library_export(
        r#"{"format":"streamsplease-library","version":2,"entries":[]}"#
    )
    .is_err());
    assert!(validate_library_export(
        r#"{"format":"streamsplease-library","version":1,"entries":[null]}"#
    )
    .is_err());
}

#[test]
fn rejects_duplicate_library_identities() {
    assert!(validate_library_export(
        r#"{"format":"streamsplease-library","version":1,"entries":[{"slug":"a-show"},{"slug":"a-show"}]}"#
    )
    .is_err());
    assert!(validate_library_export(
        r#"{"format":"streamsplease-library","version":1,"entries":[{"slug":"a-show","anilistId":5},{"slug":"b-show","anilistId":5}]}"#
    )
    .is_err());
}

#[test]
fn requires_json_library_file_paths() {
    assert_eq!(
        json_file_path(PathBuf::from("backup"), true).unwrap(),
        PathBuf::from("backup.json")
    );
    assert!(json_file_path(PathBuf::from("backup.JSON"), false).is_ok());
    assert!(json_file_path(PathBuf::from("backup"), false).is_err());
    assert!(json_file_path(PathBuf::from("backup.txt"), true).is_err());
}

#[test]
fn round_trips_library_files_atomically() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("library.json");
    write_export(&path, "{\"ok\":true}").unwrap();
    assert_eq!(read_library_source(&path).unwrap(), "{\"ok\":true}");
}
