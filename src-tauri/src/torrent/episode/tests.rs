use super::{pack_episodes, select_file, validate_episode};
use crate::torrent::files::validate_component;

const MIXED_FILES: [&str; 13] = [
    "Extras/Fool Night S01E01.mkv",
    "Fool.Night.S01E12.Epilogue.1080p.NF.WEB-DL.mkv",
    "[Group] Fool Night - 01 [1080p NF WEB-DL HEVC EAC3][MultiSub][23DA25A3].mkv",
    "Fool Night - 02 [720p].mkv",
    "Fool Night (EP02) [1080p].mkv",
    "Fool Night - 03.ass",
    "Specials/Fool Night - 03.mkv",
    "Fool Night OVA - 03.mkv",
    "Fool Night - 04.5.mkv",
    "Fool.Night.05.1080p.WEB.mkv",
    "06 - A title.mp4",
    "Fool Night (07) [1080p].mkv",
    "Fool Night [2026] (1080p).mkv",
];

const VIDEOS: [(&str, u64); 9] = [
    ("Extras/NCOP - 01.mkv", 10),
    ("Episode 1.ass", 1),
    ("[Group] Example - 01 [1080p].mkv", 200),
    ("Example - 11.mkv", 900),
    ("Example.S01E02.1080p.MKV", 500),
    ("Example - 03v2 [ABC].mp4", 600),
    ("Example - 03.5.mkv", 100),
    ("04.mkv", 444),
    ("Example Ep. 05.mkv", 450),
];

#[test]
fn pack_listing_and_selection_agree_across_mixed_names_gaps_and_extras() {
    let files = MIXED_FILES.map(|path| (path.to_owned(), 200));
    let numbers = pack_episodes(&files).unwrap();
    assert_eq!(numbers, [1, 5, 6, 7, 12]);
    let select =
        |episode: &str| select_file(MIXED_FILES.into_iter().map(|name| (name, 200)), episode);
    for (number, index) in numbers.into_iter().zip([2, 9, 10, 11, 1]) {
        assert_eq!(select(&number.to_string()).unwrap(), index);
    }
    assert!(select("02").is_err());
    assert!(select("03").is_err());
}

#[test]
fn a_standalone_movie_has_no_numbered_pack_episodes() {
    assert!(pack_episodes(&[("Movie.mkv".into(), 1)])
        .unwrap()
        .is_empty());
}

#[test]
fn selects_episode_in_original_file_order_without_extras() {
    for (requested, expected) in [
        ("1", 2),
        ("02", 4),
        ("03", 5),
        ("3.5", 6),
        ("04", 7),
        ("5", 8),
    ] {
        let selected = select_file(VIDEOS.into_iter(), requested).unwrap();
        assert_eq!(selected, expected);
    }
    assert!(select_file(VIDEOS.into_iter(), "6").is_err());
}

#[test]
fn refuses_ambiguous_or_missing_episode_instead_of_playing_largest_video() {
    let files = [("Show S01E01.mkv", 100), ("Show S02E01.mkv", 900)];
    assert!(select_file(files.into_iter(), "01").is_err());
    assert!(select_file(files.into_iter(), "02").is_err());
    assert!(select_file([("Show S01E11.mkv", 90)].into_iter(), "01").is_err());
    assert_eq!(
        select_file([("86 - 01.mkv", 7), ("86 - 02.mkv", 12)].into_iter(), "02").unwrap(),
        1
    );
    assert!(select_file([("zero.mkv", 0), ("readme.txt", 5)].into_iter(), "01").is_err());
    assert_eq!(
        select_file([("Movie.mkv", 50)].into_iter(), "01").unwrap(),
        0
    );
}

#[test]
fn rejects_invalid_selection_inputs() {
    for name in [
        "..", ".", "C:", "aux.mkv", "NUL", "a\\b", "x/y", "short. ", "a\0b",
    ] {
        assert!(validate_component(name).is_err());
    }
    assert!(validate_component("[Group] Show - 01.mkv").is_ok());
    for episode in ["", " ", "01\n", "12345678901234567"] {
        assert!(validate_episode(episode).is_err());
    }
}
