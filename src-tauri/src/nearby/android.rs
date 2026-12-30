use std::{collections::VecDeque, time::Duration};

use serde_json::json;
use tauri::AppHandle;
use tauri_plugin_streamsplease_mobile::send;
use tokio::time::{sleep, timeout};

use super::{Change, UNAVAILABLE};
use crate::room::new_ticket;

pub(super) struct Discovery {
    app: AppHandle,
    key: String,
}

pub(super) struct Browser {
    discovery: Discovery,
    updates: VecDeque<Change>,
}

impl Discovery {
    pub(super) async fn publish(app: AppHandle, instance: &str, port: u16) -> Result<Self, String> {
        let discovery = Self {
            app,
            key: new_ticket(),
        };
        let args = json!({ "key": discovery.key, "instance": instance, "port": port });
        let start = send::<()>(&discovery.app, "startNearby", args);
        timeout(Duration::from_secs(8), start)
            .await
            .map_err(|_| UNAVAILABLE)??;
        Ok(discovery)
    }
}

impl Drop for Discovery {
    fn drop(&mut self) {
        let app = self.app.clone();
        let args = json!({ "key": self.key });
        tauri::async_runtime::spawn(async move {
            let _ = send::<()>(&app, "stopNearby", args).await;
        });
    }
}

impl Browser {
    pub(super) async fn open(app: AppHandle) -> Result<Self, String> {
        let discovery = Discovery::publish(app, "", 0).await?;
        Ok(Self {
            discovery,
            updates: VecDeque::new(),
        })
    }

    pub(super) async fn next(&mut self) -> Result<Change, String> {
        loop {
            if let Some(update) = self.updates.pop_front() {
                return Ok(update);
            }
            sleep(Duration::from_millis(650)).await;
            let args = json!({ "key": self.discovery.key });
            let read = send(&self.discovery.app, "nearbyChanges", args);
            self.updates = timeout(Duration::from_secs(5), read)
                .await
                .map_err(|_| UNAVAILABLE)??;
        }
    }
}
