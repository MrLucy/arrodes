use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::Mutex,
};

use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager, WebviewWindow};
use tempfile::NamedTempFile;

#[derive(Default)]
pub struct StorageLock(Mutex<()>);

pub fn with_storage_lock<T>(
    app: &AppHandle,
    operation: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let state = app.state::<StorageLock>();
    let _lock = state.0.lock().map_err(|_| "应用存储暂时不可用。")?;
    operation()
}

fn config_directory(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|error| format!("无法定位应用配置目录。{error}"))
}

pub fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(config_directory(app)?.join("config.json"))
}

#[tauri::command]
pub async fn open_config_directory(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主窗口打开应用配置目录。".into());
    }
    let directory = config_directory(window.app_handle())?;
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建应用配置目录。{error}"))?;
    tauri_plugin_opener::open_path(directory, None::<&str>)
        .map_err(|error| format!("无法打开应用配置目录。{error}"))
}

pub struct AppConfig<'a> {
    path: &'a Path,
    fields: Map<String, Value>,
}

impl<'a> AppConfig<'a> {
    pub fn open(path: &'a Path) -> Result<Self, String> {
        let fields = match fs::read(path) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|_| "config.json 格式无效，请检查配置文件。")?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => Map::new(),
            Err(error) => return Err(format!("无法读取 config.json。{error}")),
        };
        Ok(Self { path, fields })
    }

    pub fn get<T: DeserializeOwned>(&self, key: &str) -> Result<Option<T>, String> {
        self.fields
            .get(key)
            .map(|value| {
                T::deserialize(value).map_err(|_| format!("config.json 中的 {key} 配置格式无效。"))
            })
            .transpose()
    }

    pub fn set(&mut self, key: &str, value: impl Serialize) -> Result<(), String> {
        self.fields.insert(
            key.to_owned(),
            serde_json::to_value(value).map_err(|_| format!("无法写入 {key} 配置。"))?,
        );

        let save = || -> Result<(), Box<dyn std::error::Error>> {
            let directory = self.path.parent().ok_or("应用配置目录无效。")?;
            fs::create_dir_all(directory)?;
            let file = NamedTempFile::new_in(directory)?;
            serde_json::to_writer_pretty(file.as_file(), &self.fields)?;
            file.as_file().sync_all()?;
            file.persist(self.path)?;
            Ok(())
        };
        save().map_err(|error| format!("无法保存 config.json。{error}"))
    }
}
