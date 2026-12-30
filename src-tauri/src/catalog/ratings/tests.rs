use super::*;

fn rating() -> MalRating {
    MalRating {
        mal_id: 52991,
        title: "Test & <demo> ☆".into(),
        score: 9,
        episodes: 28,
        watched: 28,
        list_status: "Completed".into(),
    }
}

#[test]
fn mapping_ids_are_bounded_and_validated_before_lookups() {
    assert!(validate_ids(&[1, 2]).is_ok());
    for invalid in [vec![], vec![0], vec![-1], vec![i64::MAX], vec![1; 201]] {
        assert!(validate_ids(&invalid).is_err());
    }
}

#[test]
fn xml_contains_only_escaped_series_details_progress_and_scores() {
    let data = ratings_xml(&[rating()]).unwrap();
    assert!(data.contains("<series_title>Test &amp; &lt;demo&gt; ☆</series_title>"));
    assert!(data.contains("<series_animedb_id>52991</series_animedb_id>"));
    assert!(data.contains("<my_score>9</my_score>"));
    assert!(data.contains("<my_status>Completed</my_status>"));
    assert!(data.contains("<my_watched_episodes>28</my_watched_episodes>"));
    assert!(data.contains("<update_on_import>0</update_on_import>"));
    assert!(data.ends_with("</myanimelist>\n"));
}

#[test]
fn empty_or_duplicate_rating_lists_are_rejected() {
    assert!(ratings_xml(&[]).is_err());
    assert!(ratings_xml(&[rating(), rating()]).is_err());
}

#[test]
fn scores_must_be_in_the_one_to_ten_range() {
    for row in [
        MalRating {
            score: 11,
            ..rating()
        },
        MalRating {
            score: 0,
            ..rating()
        },
    ] {
        assert!(ratings_xml(&[row]).is_err());
    }
}

#[test]
fn invalid_mal_ids_and_watched_counts_are_rejected() {
    for row in [
        MalRating {
            mal_id: 0,
            ..rating()
        },
        MalRating {
            watched: 100_000,
            ..rating()
        },
    ] {
        assert!(ratings_xml(&[row]).is_err());
    }
}

#[test]
fn unsafe_titles_and_unknown_list_statuses_are_rejected() {
    for row in [
        MalRating {
            title: "bad\0title".into(),
            ..rating()
        },
        MalRating {
            list_status: "<bad>".into(),
            ..rating()
        },
    ] {
        assert!(ratings_xml(&[row]).is_err());
    }
}

#[test]
fn xml_export_requires_an_xml_extension() {
    assert!(xml_path("ratings.exe".into()).is_err());
    assert!(xml_path("ratings.XML".into()).is_ok());
    assert_eq!(
        xml_path("ratings".into()).unwrap(),
        PathBuf::from("ratings.xml")
    );
}
