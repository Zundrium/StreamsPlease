use std::collections::BTreeMap;

use regex::{Error, Regex, RegexBuilder};

use super::config::{Archive, Document, Field, Operation, Parse, Pattern, ProviderConfig};

const MAX_PATTERN: usize = 512;
const MAX_PATTERNS: usize = 128;
const SMALL_REGEX_BYTES: usize = 64 * 1024;
const REGEX_BYTES: usize = 1024 * 1024;
const TOTAL_REGEX_BYTES: usize = 16 * 1024 * 1024;
const TOTAL_TOO_LARGE: &str = "makes the regular expressions together larger than 16 MB";
const UNSUPPORTED: &str = "is not a supported regular expression";

type Found<'a> = Vec<(String, &'a mut Pattern)>;

pub(super) fn compile_patterns(document: &mut Document) -> Result<(), String> {
    let mut found = Vec::new();
    for (index, provider) in document.providers.iter_mut().enumerate() {
        find_in_provider(provider, &format!("providers[{index}]"), &mut found);
    }
    if found.len() > MAX_PATTERNS {
        let problem = format!("hold more than {MAX_PATTERNS} regular expressions");
        return Err(format!("providers: {problem}."));
    }
    let mut budget = TOTAL_REGEX_BYTES;
    found.into_iter().try_for_each(|(path, pattern)| {
        let compiled = pattern.compile(&mut budget);
        compiled.map_err(|problem| format!("{path}: {problem}."))
    })
}

fn find_in_provider<'a>(provider: &'a mut ProviderConfig, path: &str, found: &mut Found<'a>) {
    if let Some(file) = &mut provider.torrent_file {
        file.id_pattern.whole = true;
        found.push((
            format!("{path}.torrentFile.idPattern"),
            &mut file.id_pattern,
        ));
    }
    if let Some(search) = &mut provider.search {
        find_in_operation(search, &format!("{path}.search"), found);
    }
    if let Some(archive) = &mut provider.archive {
        find_in_archive(archive, &format!("{path}.archive"), found);
    }
}

fn find_in_archive<'a>(archive: &'a mut Archive, path: &str, found: &mut Found<'a>) {
    let operations = [
        ("index", Some(&mut archive.index)),
        ("show", Some(&mut archive.show)),
        ("releases", Some(&mut archive.releases)),
        ("schedule", archive.schedule.as_mut()),
    ];
    for (name, operation) in operations {
        if let Some(operation) = operation {
            find_in_operation(operation, &format!("{path}.{name}"), found);
        }
    }
}

fn find_in_operation<'a>(operation: &'a mut Operation, path: &str, found: &mut Found<'a>) {
    for (index, attempt) in operation.attempts.iter_mut().enumerate() {
        let path = format!("{path}.attempts[{index}].parse");
        find_in_parse(&mut attempt.parse, &path, found);
    }
}

fn find_in_parse<'a>(parse: &'a mut Parse, path: &str, found: &mut Found<'a>) {
    find_in_fields(&mut parse.fields, &format!("{path}.fields"), found);
    for (index, rule) in parse.conditions.iter_mut().enumerate() {
        let pattern = rule.matches.iter_mut();
        found.extend(pattern.map(|item| (format!("{path}.where[{index}].matches"), item)));
    }
    let empty = parse.empty_when.as_mut();
    let pattern = empty.and_then(|empty| empty.matches.as_mut());
    found.extend(pattern.map(|item| (format!("{path}.emptyWhen.matches"), item)));
}

fn find_in_fields<'a>(fields: &'a mut BTreeMap<String, Field>, path: &str, found: &mut Found<'a>) {
    for (name, field) in fields {
        let path = format!("{path}.{name}");
        let pattern = field.regex.iter_mut();
        found.extend(pattern.map(|item| (format!("{path}.regex"), item)));
        find_in_fields(&mut field.fields, &format!("{path}.fields"), found);
    }
}

fn build(text: &str, size: usize) -> Result<Regex, Error> {
    RegexBuilder::new(text)
        .size_limit(size)
        .dfa_size_limit(REGEX_BYTES)
        .build()
}

fn build_within(text: &str, budget: &mut usize) -> Result<Regex, String> {
    let most = REGEX_BYTES.min(*budget);
    let mut size = SMALL_REGEX_BYTES.min(most);
    let mut built = build(text, size);
    while size < most && matches!(built, Err(Error::CompiledTooBig(_))) {
        size = most.min(size * 2);
        built = build(text, size);
    }
    *budget -= size;
    let shared = most < REGEX_BYTES && matches!(built, Err(Error::CompiledTooBig(_)));
    built.map_err(|_| if shared { TOTAL_TOO_LARGE } else { UNSUPPORTED }.into())
}

impl Pattern {
    fn compile(&mut self, budget: &mut usize) -> Result<(), String> {
        if self.text.len() > MAX_PATTERN {
            return Err(format!("is longer than {MAX_PATTERN} bytes"));
        }
        let mut regex = build_within(&self.text, budget)?;
        if self.whole {
            regex = build_within(&format!("^(?:{})$", self.text), budget)?;
        }
        self.regex = Some(regex);
        Ok(())
    }

    pub(super) fn is_match(&self, value: &str) -> bool {
        let regex = self.regex.as_ref();
        regex.is_some_and(|regex| regex.is_match(value))
    }

    pub(super) fn capture(&self, value: &str) -> Option<String> {
        let captures = self.regex.as_ref()?.captures(value)?;
        let group = captures.get(1).or_else(|| captures.get(0))?;
        Some(group.as_str().to_owned())
    }
}
