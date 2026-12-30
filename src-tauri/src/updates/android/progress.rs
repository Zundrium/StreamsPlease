const PROGRESS_BYTES: usize = 1_048_576;

#[derive(Default)]
pub(super) struct DownloadProgress {
    received: u64,
    unreported: usize,
}

impl DownloadProgress {
    pub(super) fn receive(&mut self, length: usize, expected: u64) -> Result<(), String> {
        self.received += length as u64;
        if self.received > expected {
            return Err("The update download is larger than expected.".into());
        }
        self.unreported += length;
        Ok(())
    }

    pub(super) fn take_batch(&mut self) -> Option<usize> {
        (self.unreported >= PROGRESS_BYTES).then(|| std::mem::take(&mut self.unreported))
    }

    pub(super) fn finish(self, expected: u64) -> Result<(), String> {
        if self.received != expected {
            return Err("The update download is incomplete.".into());
        }
        Ok(())
    }
}
