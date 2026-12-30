use scraper::{ElementRef, Html, Selector};

use super::{Field, Node, MAX_TEXT};

pub(super) fn with_root<T>(
    body: &[u8],
    read: impl FnOnce(&ElementRef<'_>) -> Result<T, String>,
) -> Result<T, String> {
    let page = Html::parse_document(&String::from_utf8_lossy(body));
    read(&page.root_element())
}

fn joined_text(element: ElementRef<'_>) -> Option<String> {
    let mut text = String::new();
    for word in element.text().flat_map(str::split_whitespace) {
        if !text.is_empty() {
            text.push(' ');
        }
        text.push_str(word);
        if text.len() > MAX_TEXT {
            return None;
        }
    }
    Some(text)
}

impl Node for ElementRef<'_> {
    fn select(&self, path: &str, limit: usize) -> Vec<Self> {
        if path.is_empty() {
            return vec![*self];
        }
        let Ok(selector) = Selector::parse(path) else {
            return Vec::new();
        };
        ElementRef::select(self, &selector).take(limit).collect()
    }

    fn read(&self, field: &Field) -> Option<String> {
        let element = if field.path.is_empty() {
            *self
        } else {
            let selector = Selector::parse(&field.path).ok()?;
            ElementRef::select(self, &selector).next()?
        };
        match &field.attr {
            Some(name) => element.value().attr(name).map(|text| text.trim().into()),
            None => joined_text(element),
        }
    }
}
