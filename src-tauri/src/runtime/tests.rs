#[cfg(target_os = "windows")]
#[test]
fn bundled_trailer_runtime_is_present_for_desktop_development() {
    assert!(super::trailer_runtime_dir(None).is_some());
}
