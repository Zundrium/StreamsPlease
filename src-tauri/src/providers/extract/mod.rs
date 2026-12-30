mod html;
mod json;
mod xml;

use std::collections::{BTreeMap, HashMap};

use scraper::Selector;

pub(super) use json::MAX_KEYS;

use super::config::{Condition, Field, Format, Parse, ParseType, Pattern};

const MAX_ROWS: usize = 20_000;
const MAX_TEXT: usize = 32 * 1024;
const MAX_TOTAL_TEXT: usize = 16 * 1024 * 1024;
const MAX_PATH: usize = 256;

#[derive(Clone, Copy, PartialEq)]
pub(super) enum PathUse {
    Rows,
    Value,
}

#[derive(Debug)]
pub(super) enum Cell {
    Text(String),
    Rows(Vec<Row>),
}

#[derive(Debug, Default)]
pub(super) struct Row(HashMap<String, Cell>);

impl Row {
    pub(super) fn text(&self, name: &str) -> Option<&str> {
        match self.0.get(name)? {
            Cell::Text(text) => Some(text),
            Cell::Rows(_) => None,
        }
    }

    pub(super) fn rows(&self, name: &str) -> &[Row] {
        match self.0.get(name) {
            Some(Cell::Rows(rows)) => rows,
            _ => &[],
        }
    }

    pub(super) fn owned(&self, name: &str) -> String {
        self.text(name).unwrap_or_default().to_owned()
    }
}

trait Node: Sized {
    fn select(&self, path: &str, limit: usize) -> Vec<Self>;
    fn read(&self, field: &Field) -> Option<String>;
}

struct Budget {
    rows: usize,
    text: usize,
}

impl Budget {
    fn select<N: Node>(&mut self, node: &N, items: &str) -> Result<Vec<N>, String> {
        let nodes = node.select(items, self.rows + 1);
        let rows = self.rows.checked_sub(nodes.len());
        self.rows = rows.ok_or("returned too many rows")?;
        Ok(nodes)
    }

    fn spend(&mut self, text: String) -> Result<Cell, String> {
        let left = self.text.checked_sub(text.len());
        self.text = left.ok_or("returned too much text")?;
        Ok(Cell::Text(text))
    }
}

pub(super) fn check_path(kind: ParseType, path: &str, used: PathUse) -> Result<(), String> {
    if path.len() > MAX_PATH {
        return Err(format!("is longer than {MAX_PATH} bytes"));
    }
    match kind {
        _ if path.is_empty() => Ok(()),
        ParseType::Json => check_pointer(path, used),
        ParseType::Xml => Ok(()),
        ParseType::Html => Selector::parse(path)
            .map(drop)
            .map_err(|_| "is not a supported CSS selector".into()),
    }
}

fn check_pointer(path: &str, used: PathUse) -> Result<(), String> {
    if !path.starts_with('/') {
        return Err("must be a JSON pointer".into());
    }
    if used == PathUse::Value && path.split('/').any(|part| part == "*") {
        return Err("can only use * in items".into());
    }
    Ok(())
}

fn parse_rows(parse: &Parse, body: &[u8]) -> Result<Vec<Row>, String> {
    match parse.kind {
        ParseType::Json => json::with_root(body, |root| read_rows(root, parse)),
        ParseType::Xml => xml::with_root(body, |root| read_rows(root, parse)),
        ParseType::Html => html::with_root(body, |root| read_rows(root, parse)),
    }
}

pub(super) fn extract(
    parse: &Parse,
    body: &[u8],
    readable: fn(&Row) -> bool,
) -> Result<Vec<Row>, String> {
    let mut rows = parse_rows(parse, body)?;
    let found = !rows.is_empty();
    rows.retain(|row| parse.conditions.iter().all(|rule| row.has(&rule.field)) && readable(row));
    if found && rows.is_empty() {
        return Err("returned rows this configuration cannot read".into());
    }
    rows.retain(|row| parse.conditions.iter().all(|rule| rule.accepts(row)));
    Ok(rows)
}

impl Row {
    fn has(&self, name: &str) -> bool {
        self.0.contains_key(name)
    }
}

impl Condition {
    fn accepts(&self, row: &Row) -> bool {
        let Some(text) = row.text(&self.field) else {
            return false;
        };
        let equal = self.equals.as_ref().is_none_or(|value| value == text);
        equal && is_match(self.matches.as_ref(), text)
    }
}

fn is_match(pattern: Option<&Pattern>, text: &str) -> bool {
    pattern.is_none_or(|pattern| pattern.is_match(text))
}

fn read_rows<N: Node>(root: &N, parse: &Parse) -> Result<Vec<Row>, String> {
    let mut budget = Budget {
        rows: MAX_ROWS,
        text: MAX_TOTAL_TEXT,
    };
    let nodes = budget.select(root, &parse.items)?;
    if nodes.is_empty() && !is_empty_page(root, parse) {
        return Err("returned a page this configuration does not recognise".into());
    }
    let rows = nodes.iter();
    rows.map(|node| read_row(node, &parse.fields, &mut budget))
        .collect()
}

fn is_empty_page<N: Node>(root: &N, parse: &Parse) -> bool {
    let Some(empty) = &parse.empty_when else {
        return false;
    };
    let nodes = root.select(&empty.path, MAX_ROWS);
    nodes.iter().any(|node| {
        empty.matches.is_none()
            || node
                .read(&Field::default())
                .is_some_and(|text| is_match(empty.matches.as_ref(), &text))
    })
}

fn read_row<N: Node>(
    node: &N,
    fields: &BTreeMap<String, Field>,
    budget: &mut Budget,
) -> Result<Row, String> {
    let mut row = Row::default();
    for (name, field) in fields {
        match read_cell(node, field, budget)? {
            Some(cell) => drop(row.0.insert(name.clone(), cell)),
            None if field.required => return Err(format!("did not return the {name} field")),
            None => {}
        }
    }
    Ok(row)
}

fn read_cell<N: Node>(
    node: &N,
    field: &Field,
    budget: &mut Budget,
) -> Result<Option<Cell>, String> {
    let Some(items) = &field.items else {
        let text = read_text(node, field);
        return text.map(|text| budget.spend(text)).transpose();
    };
    let nodes = budget.select(node, items)?.into_iter();
    let rows: Result<Vec<_>, _> = nodes
        .map(|node| read_row(&node, &field.fields, budget))
        .collect();
    Ok(Some(rows?).filter(|rows| !rows.is_empty()).map(Cell::Rows))
}

fn read_text<N: Node>(node: &N, field: &Field) -> Option<String> {
    node.read(field)
        .filter(|text| text.len() <= MAX_TEXT)
        .and_then(|text| convert(field, text))
        .or_else(|| field.default.clone())
}

fn convert(field: &Field, mut text: String) -> Option<String> {
    if let Some(pattern) = &field.regex {
        text = pattern.capture(&text)?;
    }
    if let Some(map) = &field.map {
        text = map.get(&text)?.clone();
    }
    match field.format {
        Some(format) => format.apply(&text),
        None => Some(text),
    }
}

impl Format {
    fn apply(self, text: &str) -> Option<String> {
        match self {
            Self::Utc => utc(text),
            Self::Unix => unix(text.parse().ok()?),
        }
    }
}

fn utc(text: &str) -> Option<String> {
    let (day, time) = text.trim().split_once([' ', 'T'])?;
    let digits = |text: &str, mark| text.bytes().all(|b| b.is_ascii_digit() || b == mark);
    let valid = day.len() == 10 && digits(day, b'-');
    let valid = valid && matches!(time.len(), 5 | 8) && digits(time, b':');
    valid.then(|| format!("{day}T{time}Z"))
}

fn unix(seconds: u64) -> Option<String> {
    if seconds > 253_402_300_799 {
        return None;
    }
    let (year, month, day) = civil_date(seconds / 86_400);
    let (hour, minute, second) = (seconds / 3_600 % 24, seconds / 60 % 60, seconds % 60);
    Some(format!(
        "{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z"
    ))
}

fn civil_date(days: u64) -> (u64, u64, u64) {
    let shifted = days + 719_468;
    let (era, rest) = (shifted / 146_097, shifted % 146_097);
    let year = (rest - rest / 1_460 + rest / 36_524 - rest / 146_096) / 365;
    let day = rest - (365 * year + year / 4 - year / 100);
    let month = (5 * day + 2) / 153;
    let date = day - (153 * month + 2) / 5 + 1;
    let month = if month < 10 { month + 3 } else { month - 9 };
    (year + era * 400 + u64::from(month <= 2), month, date)
}
