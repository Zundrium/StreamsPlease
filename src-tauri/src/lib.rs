use std::sync::Arc;

use tauri::Manager;

mod catalog;
mod devices;
mod library_file;
#[cfg(any(target_os = "android", test))]
mod mobile;
mod profile_sync;
mod protected;
mod room;
mod runtime;
mod seeding;
mod torrent;
#[cfg(desktop)]
mod updates;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(desktop)]
    runtime::configure_bundled_media_tools();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init());
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_libmpv::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_streamsplease_mobile::init());
    builder
        .setup(|app| {
            let torrent_state = torrent::TorrentState::new(app.handle())
                .map_err(|error| format!("initializing torrent engine: {error}"))?;
            let catalog_state = catalog::CatalogState::new()
                .map_err(|error| format!("initializing catalog providers: {error}"))?;
            #[cfg(desktop)]
            app.manage(
                updates::UpdateState::new()
                    .map_err(|error| format!("initializing app updates: {error}"))?,
            );
            app.manage(torrent_state);
            app.manage(catalog_state);
            app.manage(profile_sync::ProfileSync::default());
            app.manage(Arc::new(devices::Devices::new(
                app.path().app_local_data_dir()?,
            )));
            app.manage(room::RoomService::new());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            runtime::runtime_info,
            #[cfg(target_os = "android")]
            mobile::mobile_events,
            #[cfg(target_os = "android")]
            mobile::mobile_player,
            #[cfg(desktop)]
            updates::check_for_update,
            #[cfg(desktop)]
            updates::install_update,
            profile_sync::profile_status,
            profile_sync::profile_select,
            profile_sync::profile_read,
            profile_sync::profile_write,
            profile_sync::profile_disconnect,
            devices::device_listen,
            devices::device_pair,
            devices::device_pair_stop,
            devices::device_link,
            devices::device_remove,
            devices::device_playing,
            devices::device_pause,
            #[cfg(target_os = "android")]
            devices::device_scan,
            torrent::add_magnet,
            torrent::torrent_status,
            torrent::stream_url,
            torrent::release_torrent,
            torrent::transfer_speeds,
            seeding::seeding_overview,
            seeding::set_seeding_target_ratio,
            seeding::set_seeding_upload_limit,
            seeding::remove_torrent,
            library_file::export_library_file,
            library_file::import_library_file,
            catalog::ratings::rating_mappings,
            catalog::ratings::export_mal_ratings,
            room::friends::social_profile,
            room::friends::social_update,
            room::friends::social_online,
            room::friends::social_contact,
            room::friends::social_answer,
            room::friends::social_remove,
            room::room_host,
            room::room_join,
            room::room_send,
            room::room_remove,
            room::room_lock,
            room::room_leave,
            catalog::catalog_providers,
            catalog::catalog_request,
            catalog::catalog_media,
            catalog::series::catalog_series_links,
            catalog::aniskip::episode_segments,
            catalog::nyaa::nyaa_search,
            torrent::nyaa_pack_episodes,
            catalog::subsplease::subsplease_schedule,
            catalog::subsplease::subsplease_index,
            catalog::subsplease::subsplease_show,
        ])
        .build(tauri::generate_context!())
        .expect("error while running StreamsPlease")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                tauri::async_runtime::block_on(async {
                    app.state::<room::RoomService>().shutdown().await;
                    app.state::<Arc<devices::Devices>>().shutdown().await;
                });
            }
        });
}
