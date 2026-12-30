# Release providers

- The app contains no release source. `config.rs` models the JSON document a user links to and `validate.rs` rejects it with the path of the bad field. `patterns.rs` compiles its regular expressions last, within a count and size budget. Keep source names, hosts and quirks out of this module, its tests and its docs. Tests use `example.com` hosts.
- `store.rs` keeps the link and the last valid document in protected app data. A failed refresh keeps that document. A ticket stops an older download from replacing a newer choice. The link never enters logs or error text.
- `template.rs` fills placeholders and pins the scheme and host. `http.rs` runs the attempts in order through `../catalog/http.rs` with public DNS, no proxy and redirects limited to the provider's hosts. Commands accept a provider ID and typed arguments, never a request URL.
- `extract/` turns JSON, XML and HTML into the same bounded rows. A page without rows is an error unless `emptyWhen` recognises it. `search.rs` and `archive.rs` turn rows into the IPC shapes.
- `torrents.rs` builds release magnets, matches their `xs` to a provider and builds file and release page links for the torrent backend. Release pages open from native code.
- `mod.rs` emits `provider-config-changed` after a set, refresh or remove, including the refresh at startup.

Run `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- providers::` with Windows tools. To check a real document, set `STREAMSPLEASE_PROVIDER_CONFIG` to its path and add `--ignored`. `STREAMSPLEASE_PROVIDER_OUTPUT` names an existing folder for the results.
