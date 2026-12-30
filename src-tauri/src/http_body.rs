pub(crate) async fn read_bounded_body(
    mut response: reqwest::Response,
    max_bytes: usize,
    label: &str,
) -> Result<Vec<u8>, String> {
    check_content_length(&response, max_bytes, label)?;
    let mut bytes = Vec::new();
    let failed = |error| read_error(label, error);
    while let Some(chunk) = response.chunk().await.map_err(failed)? {
        append_bounded(&mut bytes, &chunk, max_bytes, label)?;
    }
    Ok(bytes)
}

fn read_error(label: &str, error: reqwest::Error) -> String {
    let error = error.without_url();
    format!("The {label} response could not be read: {error}")
}

fn check_content_length(
    response: &reqwest::Response,
    max_bytes: usize,
    label: &str,
) -> Result<(), String> {
    if response
        .content_length()
        .is_some_and(|length| length > max_bytes as u64)
    {
        return Err(too_large_message(label));
    }
    Ok(())
}

fn append_bounded(
    target: &mut Vec<u8>,
    chunk: &[u8],
    max_bytes: usize,
    label: &str,
) -> Result<(), String> {
    if chunk.len() > max_bytes.saturating_sub(target.len()) {
        return Err(too_large_message(label));
    }
    target.extend_from_slice(chunk);
    Ok(())
}

fn too_large_message(label: &str) -> String {
    format!("The {label} response is too large.")
}

#[test]
fn bounds_response_assembly_and_names_the_provider() {
    let mut bytes = vec![0; 2];
    append_bounded(&mut bytes, &[1, 2], 4, "Example").unwrap();
    assert_eq!(bytes, [0, 0, 1, 2]);
    assert_eq!(
        append_bounded(&mut bytes, &[3], 4, "Example").unwrap_err(),
        "The Example response is too large."
    );
    assert_eq!(bytes.len(), 4);
}
