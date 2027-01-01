use std::future::Future;

use tokio::sync::watch;

#[derive(Debug)]
pub(super) enum OpenError {
    Timeout(&'static str),
    Failed(String),
}

impl From<String> for OpenError {
    fn from(message: String) -> Self {
        Self::Failed(message)
    }
}

impl OpenError {
    pub(super) fn message(self) -> String {
        match self {
            Self::Timeout(message) => message.into(),
            Self::Failed(message) => message,
        }
    }
}

#[derive(Default)]
pub(super) struct Lookup(Option<(u32, watch::Receiver<Option<u32>>)>);

impl Lookup {
    pub(super) fn new(request: Option<u32>, cancelled: &watch::Sender<Option<u32>>) -> Self {
        Self(request.map(|id| (id, cancelled.subscribe())))
    }

    pub(super) async fn wait<T>(&self, task: impl Future<Output = T>) -> Result<T, OpenError> {
        let Some((id, cancelled)) = &self.0 else {
            return Ok(task.await);
        };
        let mut cancelled = cancelled.clone();
        tokio::select! {
            biased;
            _ = cancelled.wait_for(|value| *value == Some(*id)) =>
                Err(OpenError::Failed("Release lookup cancelled.".into())),
            result = task => Ok(result),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::torrent::serialize_opening;
    use std::{future::pending, time::Duration};

    #[test]
    fn only_a_solo_timeout_asks_for_another_lookup() {
        let timeout = || Err(OpenError::Timeout("Waiting"));
        assert!(serialize_opening(timeout(), true).unwrap().is_null());
        assert_eq!(serialize_opening(timeout(), false).unwrap_err(), "Waiting");
        let invalid = Err(OpenError::Failed("Invalid metadata".to_owned()));
        assert_eq!(
            serialize_opening(invalid, true).unwrap_err(),
            "Invalid metadata"
        );
    }

    #[tokio::test]
    async fn cancellation_is_specific_to_the_pending_request_even_before_it_starts() {
        let (cancelled, _) = watch::channel(None);
        cancelled.send_replace(Some(7));
        let lookup = Lookup::new(Some(7), &cancelled);
        assert!(lookup.wait(async {}).await.is_err());
        let next = Lookup::new(Some(8), &cancelled);
        assert_eq!(next.wait(async { 5 }).await.unwrap(), 5);
        let blocked = next.wait(pending::<()>());
        let limited = tokio::time::timeout(Duration::from_secs(2), blocked);
        let (result, _) = tokio::join!(limited, async { cancelled.send_replace(Some(8)) });
        assert!(result.unwrap().is_err());
    }
}
