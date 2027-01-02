use std::sync::Arc;

use tauri::Manager;

mod catalog;
mod devices;
mod display;
#[cfg(desktop)]
mod fullscreen;
mod http_body;
mod library_file;
#[cfg(any(target_os = "android", test))]
mod mobile;
mod nearby;
mod profile_sync;
mod protected;
mod providers;
mod room;
mod runtime;
mod seeding;
mod torrent;
mod updates;
mod vpn;

const COMMANDS: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
    runtime::runtime_info,
    display::hdr_formats,
    #[cfg(target_os = "android")]
    runtime::is_television,
    #[cfg(desktop)]
    fullscreen::window_fullscreen,
    #[cfg(target_os = "android")]
    mobile::mobile_events,
    #[cfg(target_os = "android")]
    mobile::mobile_player,
    #[cfg(desktop)]
    updates::desktop::check_for_update,
    #[cfg(desktop)]
    updates::desktop::install_update,
    #[cfg(target_os = "android")]
    updates::android::check_for_update,
    #[cfg(target_os = "android")]
    updates::android::install_update,
    profile_sync::profile_status,
    profile_sync::profile_select,
    profile_sync::profile_read,
    profile_sync::profile_write,
    profile_sync::profile_disconnect,
    devices::device_listen,
    nearby::nearby_browse,
    nearby::nearby_stop,
    nearby::nearby_confirm,
    devices::device_pair,
    devices::device_pair_renew,
    devices::device_pair_stop,
    devices::device_link,
    devices::local::device_nearby,
    devices::device_remove,
    devices::device_group,
    devices::device_playing,
    devices::device_pause,
    devices::device_join,
    devices::device_answer,
    devices::device_provider_offer,
    devices::device_provider_copy,
    devices::device_vpn_offer,
    devices::device_vpn_copy,
    #[cfg(target_os = "android")]
    devices::device_scan,
    torrent::add_magnet,
    torrent::cancel_magnet,
    torrent::link::torrent_link,
    torrent::torrent_status,
    torrent::stream_url,
    torrent::release_torrent,
    torrent::reconnect_torrent,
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
    room::room_pass,
    room::room_leave,
    catalog::catalog_providers,
    catalog::catalog_request,
    catalog::catalog_media,
    catalog::catalog_popular,
    catalog::catalog_titles,
    catalog::series::catalog_series_links,
    catalog::aniskip::episode_segments,
    torrent::provider_pack_episodes,
    providers::provider_config,
    providers::provider_config_set,
    providers::provider_config_choose,
    providers::provider_config_can_choose,
    providers::provider_config_refresh,
    providers::provider_config_remove,
    providers::provider_search,
    providers::provider_index,
    providers::provider_schedule,
    providers::provider_show,
    providers::provider_release_page,
    providers::provider_open_release,
    vpn::vpn_status,
    vpn::vpn_set,
    vpn::vpn_choose,
    vpn::vpn_enable,
    vpn::vpn_remove,
];

fn plugins() -> tauri::Builder<tauri::Wry> {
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
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    providers::start(app)?;
    vpn::start(app)?;
    let torrent_state = torrent::TorrentState::new(app.handle())
        .map_err(|error| format!("initializing torrent engine: {error}"))?;
    let catalog_state = catalog::CatalogState::new()
        .map_err(|error| format!("initializing catalog providers: {error}"))?;
    setup_updates(app)?;
    app.manage(torrent_state);
    app.manage(catalog_state);
    Ok(setup_sharing(app)?)
}

fn setup_updates(app: &tauri::App) -> Result<(), String> {
    let updates = updates::UpdateState::new()
        .map_err(|error| format!("initializing app updates: {error}"))?;
    app.manage(updates);
    #[cfg(desktop)]
    app.manage(fullscreen::WindowedPlacement::default());
    Ok(())
}

fn setup_sharing(app: &tauri::App) -> tauri::Result<()> {
    app.manage(profile_sync::ProfileSync::default());
    app.manage(nearby::Nearby::default());
    let data_dir = app.path().app_local_data_dir()?;
    let providers = app.state::<Arc<providers::ProviderState>>().inner().clone();
    let vpn = app.state::<Arc<vpn::VpnState>>().inner().clone();
    app.manage(Arc::new(devices::Devices::new(data_dir, providers, vpn)));
    app.manage(room::RoomService::new());
    Ok(())
}

fn on_event(app: &tauri::AppHandle, event: tauri::RunEvent) {
    if let tauri::RunEvent::Exit = event {
        tauri::async_runtime::block_on(async {
            app.state::<room::RoomService>().shutdown().await;
            app.state::<Arc<devices::Devices>>().shutdown().await;
        });
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(desktop)]
    runtime::configure_bundled_media_tools();
    plugins()
        .setup(setup)
        .invoke_handler(COMMANDS)
        .build(tauri::generate_context!())
        .expect("error while running StreamsPlease")
        .run(on_event);
}
