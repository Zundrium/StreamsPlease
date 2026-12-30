use std::{io::Write, path::Path};

use tempfile::NamedTempFile;
#[cfg(windows)]
use windows::{
    core::{Array, HSTRING},
    Security::Cryptography::{CryptographicBuffer, DataProtection::DataProtectionProvider},
};

fn storage_error(error: std::io::Error) -> String {
    format!("Could not save protected app data: {error}")
}

pub fn save(path: &Path, plain: &[u8], create: bool) -> Result<(), String> {
    let bytes = protect(plain, true)?;
    let directory = path.parent().ok_or("Cannot find app data.")?;
    let mut file = NamedTempFile::new_in(directory).map_err(storage_error)?;
    file.write_all(&bytes).map_err(storage_error)?;
    file.as_file().sync_all().map_err(storage_error)?;
    if create {
        file.persist_noclobber(path)
    } else {
        file.persist(path)
    }
    .map_err(|error| storage_error(error.error))?;
    Ok(())
}

#[cfg(windows)]
fn transform(bytes: &[u8], encrypt: bool) -> windows::core::Result<Vec<u8>> {
    let buffer = CryptographicBuffer::CreateFromByteArray(bytes)?;
    let result = if encrypt {
        let local = DataProtectionProvider::CreateOverloadExplicit(&HSTRING::from("LOCAL=user"))?;
        local.ProtectAsync(&buffer)?.get()?
    } else {
        DataProtectionProvider::new()?
            .UnprotectAsync(&buffer)?
            .get()?
    };
    let mut output = Array::new();
    CryptographicBuffer::CopyToByteArray(&result, &mut output)?;
    Ok(output.to_vec())
}

#[cfg(windows)]
pub fn protect(bytes: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    transform(bytes, encrypt)
        .map_err(|error| format!("Windows could not access your protected app data: {error}"))
}

#[cfg(not(windows))]
pub fn protect(bytes: &[u8], _: bool) -> Result<Vec<u8>, String> {
    Ok(bytes.to_vec())
}
