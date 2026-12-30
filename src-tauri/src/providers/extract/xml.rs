use quick_xml::{
    events::{BytesStart, Event},
    Reader,
};

use super::{Field, Node};

const MAX_DEPTH: usize = 32;
const MAX_NODES: usize = 200_000;

#[derive(Debug, Default)]
pub(super) struct Element {
    name: String,
    attrs: Vec<(String, String)>,
    text: String,
    children: Vec<Element>,
}

pub(super) fn with_root<T>(
    body: &[u8],
    read: impl FnOnce(&&Element) -> Result<T, String>,
) -> Result<T, String> {
    let text = std::str::from_utf8(body).map_err(|_| "returned invalid text".to_string())?;
    let root = Tree::parse(text).ok_or("returned an invalid XML document")?;
    read(&&root)
}

struct Tree {
    open: Vec<Element>,
    nodes: usize,
}

impl Tree {
    fn parse(text: &str) -> Option<Element> {
        let mut reader = Reader::from_str(text);
        let mut tree = Self {
            open: vec![Element::default()],
            nodes: 0,
        };
        loop {
            match reader.read_event().ok()? {
                Event::Eof => break,
                event => tree.add(event)?,
            }
        }
        let root = tree.open.pop()?;
        tree.open.is_empty().then_some(root)
    }

    fn add(&mut self, event: Event<'_>) -> Option<()> {
        match event {
            Event::Start(tag) => self.start(&tag),
            Event::Empty(tag) => self.start(&tag).and_then(|()| self.end()),
            Event::End(_) => self.end(),
            Event::Text(text) => self.push_text(&text.unescape().ok()?),
            Event::CData(text) => self.push_text(std::str::from_utf8(&text).ok()?),
            Event::DocType(_) => None,
            _ => Some(()),
        }
    }

    fn start(&mut self, tag: &BytesStart<'_>) -> Option<()> {
        self.nodes += 1;
        if self.open.len() > MAX_DEPTH || self.nodes > MAX_NODES {
            return None;
        }
        self.open.push(Element {
            name: std::str::from_utf8(tag.name().as_ref()).ok()?.to_owned(),
            attrs: attributes(tag)?,
            ..Element::default()
        });
        Some(())
    }

    fn end(&mut self) -> Option<()> {
        let element = self.open.pop()?;
        self.open.last_mut()?.children.push(element);
        Some(())
    }

    fn push_text(&mut self, text: &str) -> Option<()> {
        self.open.last_mut()?.text.push_str(text);
        Some(())
    }
}

fn attributes(tag: &BytesStart<'_>) -> Option<Vec<(String, String)>> {
    let read = |attribute: quick_xml::events::attributes::Attribute<'_>| {
        let name = std::str::from_utf8(attribute.key.as_ref()).ok()?.to_owned();
        Some((name, attribute.unescape_value().ok()?.into_owned()))
    };
    tag.attributes().map(|item| read(item.ok()?)).collect()
}

impl Node for &Element {
    fn select(&self, path: &str, limit: usize) -> Vec<Self> {
        let names = path.split('/').filter(|name| !name.is_empty());
        let mut nodes = names.fold(vec![*self], |nodes, name| {
            let children = nodes.into_iter().flat_map(|node| &node.children);
            children.filter(|child| child.name == name).collect()
        });
        nodes.truncate(limit);
        nodes
    }

    fn read(&self, field: &Field) -> Option<String> {
        let element = *self.select(&field.path, 1).first()?;
        let text = match &field.attr {
            Some(name) => &element.attrs.iter().find(|(key, _)| key == name)?.1,
            None => &element.text,
        };
        Some(text.trim().to_owned())
    }
}
