use serde_json::{json, Value};

use super::super::{
    config::Parse,
    extract::{extract, Row},
};

fn rows(parse: Value, body: &str) -> Result<Vec<Row>, String> {
    let parse: Parse = serde_json::from_value(parse).unwrap();
    extract(&parse, body.as_bytes(), |_| true)
}

fn zeros(count: usize) -> String {
    vec!["0"; count].join(",")
}

#[test]
fn a_long_parent_key_is_not_copied_for_every_row() {
    let body = format!(r#"{{"{}":[{}]}}"#, "k".repeat(1_000_000), zeros(1_000_000));
    let parse = json!({ "type": "json", "items": "/*/*", "fields": {} });
    assert!(rows(parse, &body).unwrap_err().contains("too many rows"));
}

#[test]
fn keys_have_a_bounded_length() {
    let body = json!({ "k".repeat(1024): [1], "l".repeat(1025): [2] }).to_string();
    let fields = json!({ "key": { "key": 1 }, "index": { "key": 2 } });
    let parse = json!({ "type": "json", "items": "/*/*", "fields": fields });
    let rows = rows(parse, &body).unwrap();
    assert_eq!(rows[0].text("key").map(str::len), Some(1024));
    assert_eq!(
        (rows[1].text("key"), rows[1].text("index")),
        (None, Some("0"))
    );
}

#[test]
fn nested_rows_count_towards_the_row_limit() {
    let downloads = |items| json!({ "downloads": { "items": items, "fields": {} } });
    let body = json!(vec![vec![0; 150]; 150]).to_string();
    let parse = json!({ "type": "json", "items": "/*", "fields": downloads("/*") });
    assert!(rows(parse, &body).unwrap_err().contains("too many rows"));
    let body = format!(
        "<r>{}</r>",
        format!("<a>{}</a>", "<b/>".repeat(150)).repeat(150)
    );
    let parse = json!({ "type": "xml", "items": "/r/a", "fields": downloads("b") });
    assert!(rows(parse, &body).unwrap_err().contains("too many rows"));
    let body = "<div>".repeat(210);
    let parse = json!({ "type": "html", "items": "div", "fields": downloads("div") });
    assert!(rows(parse, &body).unwrap_err().contains("too many rows"));
}

#[test]
fn text_repeated_in_many_rows_counts_towards_one_total() {
    let body = format!("{}{}", "<div>".repeat(600), "a".repeat(30_000));
    let parse = json!({ "type": "html", "items": "div", "fields": { "title": {} } });
    assert!(rows(parse, &body).unwrap_err().contains("too much text"));
    let body = format!(r#"{{"{}":[{}]}}"#, "k".repeat(1000), zeros(18_000));
    let fields = json!({ "title": { "key": 1 } });
    let parse = json!({ "type": "json", "items": "/*/*", "fields": fields });
    assert!(rows(parse, &body).unwrap_err().contains("too much text"));
}
