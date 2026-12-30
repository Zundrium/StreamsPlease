use serde_json::Value;

use super::{Field, Node};

const MAX_KEY: usize = 1024;
pub(in crate::providers) const MAX_KEYS: usize = 4;

#[derive(Clone, Copy)]
enum Key<'a> {
    Index(usize),
    Name(&'a str),
}

impl Key<'_> {
    fn text(self) -> Option<String> {
        match self {
            Self::Index(index) => Some(index.to_string()),
            Self::Name(name) => (name.len() <= MAX_KEY).then(|| name.to_owned()),
        }
    }
}

#[derive(Clone)]
pub(super) struct JsonNode<'a> {
    value: &'a Value,
    keys: [Option<Key<'a>>; MAX_KEYS],
}

pub(super) fn with_root<T>(
    body: &[u8],
    read: impl FnOnce(&JsonNode<'_>) -> Result<T, String>,
) -> Result<T, String> {
    let value = serde_json::from_slice(body).map_err(|_| "returned invalid JSON".to_string())?;
    read(&JsonNode {
        value: &value,
        keys: [None; MAX_KEYS],
    })
}

impl<'a> JsonNode<'a> {
    fn child(&self, key: Key<'a>, value: &'a Value) -> Self {
        let mut keys = self.keys;
        if let Some(free) = keys.iter_mut().find(|key| key.is_none()) {
            *free = Some(key);
        }
        Self { value, keys }
    }

    fn children(self) -> impl Iterator<Item = Self> + 'a {
        let array = self.value.as_array().into_iter().flatten().enumerate();
        let array = array.map(|(index, value)| (Key::Index(index), value));
        let object = self.value.as_object().into_iter().flatten();
        let object = object.map(|(name, value)| (Key::Name(name), value));
        let children = array.chain(object);
        children.map(move |(key, value)| self.child(key, value))
    }

    fn step(self, pointer: &str) -> Option<Self> {
        let value = self.value.pointer(pointer)?;
        Some(Self { value, ..self })
    }
}

impl Node for JsonNode<'_> {
    fn select(&self, path: &str, limit: usize) -> Vec<Self> {
        let mut nodes: Box<dyn Iterator<Item = Self> + '_> =
            Box::new(std::iter::once(self.clone()));
        for part in path.split('/').skip(1) {
            nodes = if part == "*" {
                Box::new(nodes.flat_map(Self::children))
            } else {
                let pointer = format!("/{part}");
                Box::new(nodes.filter_map(move |node| node.step(&pointer)))
            };
        }
        nodes.take(limit).collect()
    }

    fn read(&self, field: &Field) -> Option<String> {
        if let Some(key) = field.key {
            return (*self.keys.get(key.checked_sub(1)?)?)?.text();
        }
        match self.value.pointer(&field.path)? {
            Value::String(text) => Some(text.clone()),
            value @ (Value::Number(_) | Value::Bool(_)) => Some(value.to_string()),
            _ => None,
        }
    }
}
