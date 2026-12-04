mod app_config;
mod database;
mod deepseek_asr;
mod gallery_storage;
mod image_metadata;
mod model_config;
mod notch_panel;
mod notes;
mod podcast;
mod qwen_asr;
mod recording_audio;
mod recordings;
mod whiteboards;
mod workspace_history;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(app_config::StorageLock::default())
        .manage(gallery_storage::GalleryAnalysisLock::default())
        .manage(gallery_storage::scan::GalleryScan::default())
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
            notch_panel::initialize(app.handle())?;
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
            gallery_storage::get_gallery_photo_capture_metadata,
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
            notch_panel::set_notch_panel_visible,
            notch_panel::set_notch_podcast_playing,
            notch_panel::get_notch_panel_state,
            notch_panel::notch_panel_content_ready,
            notch_panel::take_notch_drops,
            notch_panel::pick_notch_upload,
            qwen_asr::get_qwen_asr_config,
            qwen_asr::update_qwen_asr_config,
            recordings::save_recording,
            recordings::get_recording_library,
            recordings::create_recording_group,
            recordings::rename_recording_group,
            recordings::move_recording_to_group,
            recordings::rename_recording,
            recordings::get_recording_waveform,
            recordings::retry_recording_transcription,
            recordings::transcribe_recording_speakers,
            recordings::rename_recording_speaker,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Arrodes");
}
