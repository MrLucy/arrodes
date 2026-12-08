mod app_config;
mod database;
mod deepseek_asr;
mod gallery_storage;
mod global_search;
mod image_metadata;
mod lan_discovery;
mod model_config;
mod notch_panel;
mod notes;
mod permissions;
mod podcast;
mod qwen_asr;
mod recording_audio;
mod recording_shortcut;
mod recordings;
mod video_metadata;
mod whiteboards;
mod workspace_history;

use tauri::{Emitter, Manager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.manage(permissions::PermissionGuide::default());

    builder
        .plugin(tauri_plugin_dialog::init())
        .manage(app_config::StorageLock::default())
        .manage(gallery_storage::GalleryAnalysisLock::default())
        .manage(gallery_storage::scan::GalleryScan::default())
        .manage(lan_discovery::LanDiscovery::default())
        .manage(lan_discovery::transfer::TransferInbox::default())
        .manage(lan_discovery::transfer::DropStaging::default())
        .manage(model_config::chat::NoteChatRequests::default())
        .manage(podcast::PodcastQueue::default())
        .manage(recordings::TranscriptionQueue::default())
        .setup(|app| {
            if let Err(error) = app
                .path()
                .app_data_dir()
                .map_err(|error| format!("无法定位应用数据目录。{error}"))
                .and_then(|directory| database::initialize(&directory))
            {
                eprintln!("{error}");
            }
            if let Err(error) = gallery_storage::initialize(app.handle()) {
                eprintln!("{error}");
            }
            if let Err(error) = model_config::initialize(app.handle()) {
                eprintln!("{error}");
            }
            recordings::schedule(app.handle(), true, true);
            podcast::schedule(app.handle(), true);
            #[cfg(target_os = "macos")]
            if let Err(error) = notch_panel::initialize(app.handle()) {
                eprintln!("无法初始化刘海面板。{error}");
            }
            #[cfg(any(target_os = "macos", target_os = "windows"))]
            if let Err(error) = recording_shortcut::initialize(app.handle()) {
                eprintln!("无法初始化录音快捷键。{error}");
            }
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = lan_discovery::settings::initialize(&handle).await {
                    eprintln!("{error}");
                }
                let _ = handle.emit_to("main", "lan-discovery:initialized", ());
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_config::open_config_directory,
            deepseek_asr::get_deepseek_asr_config,
            deepseek_asr::update_deepseek_asr_config,
            deepseek_asr::transcribe_note_dictation,
            gallery_storage::get_gallery_storage,
            gallery_storage::choose_gallery_directory,
            gallery_storage::reset_gallery_directory,
            gallery_storage::open_gallery_directory,
            gallery_storage::list_gallery_images,
            global_search::prepare_gallery_search,
            global_search::search_workspace,
            gallery_storage::create_gallery_folder,
            gallery_storage::move_gallery_image,
            gallery_storage::delete_gallery_images,
            gallery_storage::wallpaper::list_gallery_wallpaper_displays,
            gallery_storage::wallpaper::set_gallery_wallpaper,
            gallery_storage::scan::start_gallery_scan,
            gallery_storage::scan::get_gallery_scan,
            gallery_storage::scan::stop_gallery_scan,
            gallery_storage::scan::get_gallery_scan_thumbnail,
            gallery_storage::scan::import_gallery_scan,
            gallery_storage::analyze_gallery_folder,
            gallery_storage::apply_gallery_analysis,
            gallery_storage::get_gallery_photo_tags,
            gallery_storage::set_gallery_photo_tags,
            gallery_storage::get_gallery_photo_histogram,
            gallery_storage::get_gallery_video_poster,
            gallery_storage::get_gallery_photo_capture_metadata,
            lan_discovery::get_lan_discovery,
            #[cfg(debug_assertions)]
            lan_discovery::set_lan_virtual_device,
            lan_discovery::settings::get_lan_settings,
            lan_discovery::settings::update_lan_discovery,
            lan_discovery::settings::choose_lan_directory,
            lan_discovery::settings::reset_lan_directory,
            lan_discovery::transfer::pick_lan_send_paths,
            lan_discovery::transfer::begin_lan_drop,
            lan_discovery::transfer::write_lan_drop_chunk,
            lan_discovery::transfer::discard_lan_drop,
            lan_discovery::transfer::send_lan_files,
            lan_discovery::transfer::get_lan_incoming,
            lan_discovery::transfer::respond_lan_incoming,
            lan_discovery::transfer::dismiss_lan_incoming,
            model_config::list_model_configs,
            model_config::chat::stream_note_chat,
            model_config::chat::workspace::stream_workspace_chat,
            model_config::whiteboard::generate_whiteboard_diagram,
            workspace_history::save_workspace_turn,
            workspace_history::list_workspace_conversations,
            workspace_history::get_workspace_conversation,
            model_config::chat::complete_note_chat_edit,
            model_config::chat::stop_note_chat,
            model_config::save_model_config,
            model_config::delete_model_config,
            model_config::test_model_connection,
            model_config::list_daily_model_usage,
            notes::list_notes,
            notes::list_note_folders,
            notes::create_note_folder,
            notes::rename_note_folder,
            notes::delete_note_folder,
            notes::move_note_to_folder,
            notes::get_note,
            notes::create_note,
            notes::save_note,
            notes::delete_note,
            notes::save_note_image,
            whiteboards::list_whiteboards,
            whiteboards::get_whiteboard,
            whiteboards::create_whiteboard,
            whiteboards::save_whiteboard,
            podcast::get_note_podcast,
            podcast::start_note_podcast,
            permissions::get_app_permissions,
            permissions::take_permission_guide,
            permissions::request_app_permission,
            permissions::open_app_permission_settings,
            notch_panel::set_notch_panel_visible,
            #[cfg(target_os = "macos")]
            notch_panel::start_palette_recording,
            notch_panel::set_notch_podcast_playing,
            notch_panel::get_notch_panel_state,
            notch_panel::notch_panel_content_ready,
            notch_panel::take_notch_drops,
            notch_panel::pick_notch_upload,
            qwen_asr::get_qwen_asr_config,
            qwen_asr::update_qwen_asr_config,
            recording_shortcut::get_recording_shortcut,
            recording_shortcut::allow_recording_shortcut_input_monitoring,
            recording_shortcut::set_recording_shortcut,
            recordings::save_recording,
            recordings::get_recording_library,
            recordings::create_recording_group,
            recordings::rename_recording_group,
            recordings::move_recording_to_group,
            recordings::rename_recording,
            recordings::delete_recording,
            recordings::get_recording_waveform,
            recordings::retry_recording_transcription,
            recordings::transcribe_recording_speakers,
            recordings::rename_recording_speaker,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Arrodes")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<lan_discovery::LanDiscovery>().stop();
                app.state::<lan_discovery::transfer::DropStaging>().clear();
            }
        });
}
