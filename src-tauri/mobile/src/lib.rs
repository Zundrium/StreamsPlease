use serde::{de::DeserializeOwned, Serialize};
use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    AppHandle, Manager, Wry,
};

struct Mobile(PluginHandle<Wry>);

pub async fn send<T: DeserializeOwned>(
    app: &AppHandle,
    command: &str,
    args: impl Serialize,
) -> Result<T, String> {
    app.state::<Mobile>()
        .0
        .run_mobile_plugin_async(command, args)
        .await
        .map_err(|error| error.to_string())
}

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("streamsplease-mobile")
        .setup(|app, api| {
            let handle =
                api.register_android_plugin("app.streamsplease.bridge", "StreamsPlugin")?;
            app.manage(Mobile(handle));
            Ok(())
        })
        .build()
}

pub fn call<T: DeserializeOwned>(
    app: &AppHandle,
    command: &str,
    args: impl Serialize,
) -> Result<T, String> {
    app.state::<Mobile>()
        .0
        .run_mobile_plugin(command, args)
        .map_err(|error| error.to_string())
}
