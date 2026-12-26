#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
struct PendingSavePath(Mutex<Option<PathBuf>>);

#[derive(Serialize)]
struct PickedJsonFile {
    name: String,
    content: String,
}

#[tauri::command]
async fn pick_save_path(
    app: AppHandle,
    pending: State<'_, PendingSavePath>,
    filename: String,
) -> Result<Option<String>, String> {
    let safe_name = Path::new(&filename)
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("export.bin")
        .to_string();

    let mut dialog = rfd::AsyncFileDialog::new()
        .set_title("Save File")
        .set_file_name(&safe_name);

    if let Ok(download_dir) = app.path().download_dir() {
        dialog = dialog.set_directory(download_dir);
    }

    let ext = Path::new(&safe_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());

    match ext.as_deref() {
        Some("glb") => dialog = dialog.add_filter("GLB 3D Scene", &["glb"]),
        Some("fbx") => dialog = dialog.add_filter("FBX 3D Scene", &["fbx"]),
        Some("zip") => dialog = dialog.add_filter("Texture Archive (ZIP)", &["zip"]),
        Some("json") => dialog = dialog.add_filter("TerraGen 3D Project (JSON)", &["json"]),
        _ => {}
    }

    let picked = dialog.save_file().await;
    let mut slot = pending
        .0
        .lock()
        .map_err(|_| "Failed to lock save path state".to_string())?;

    if let Some(handle) = picked {
        let path = handle.path().to_path_buf();
        let display = path.to_string_lossy().into_owned();
        *slot = Some(path);
        Ok(Some(display))
    } else {
        *slot = None;
        Ok(None)
    }
}

#[tauri::command]
fn write_export_bytes(
    pending: State<'_, PendingSavePath>,
    request: Request<'_>,
) -> Result<String, String> {
    let target_path = {
        let mut slot = pending
            .0
            .lock()
            .map_err(|_| "Failed to lock save path state".to_string())?;
        slot.take()
            .ok_or_else(|| "No save destination was selected".to_string())?
    };

    let bytes = match request.body() {
        InvokeBody::Raw(data) => data,
        InvokeBody::Json(_) => {
            return Err("Expected raw binary payload".to_string());
        }
    };

    fs::write(&target_path, bytes).map_err(|e| format!("Failed to save file: {e}"))?;
    Ok(target_path.to_string_lossy().into_owned())
}

#[tauri::command]
async fn pick_open_json(app: AppHandle) -> Result<Option<PickedJsonFile>, String> {
    let mut dialog = rfd::AsyncFileDialog::new()
        .set_title("Import TerraGen 3D Project")
        .add_filter("JSON Project", &["json"]);

    if let Ok(download_dir) = app.path().download_dir() {
        dialog = dialog.set_directory(download_dir);
    }

    let Some(handle) = dialog.pick_file().await else {
        return Ok(None);
    };

    let path = handle.path();
    let content = fs::read_to_string(path)
        .map_err(|e| format!("Failed to read JSON file: {e}"))?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("project.json")
        .to_string();

    Ok(Some(PickedJsonFile { name, content }))
}

fn main() {
    tauri::Builder::default()
        .manage(PendingSavePath::default())
        .invoke_handler(tauri::generate_handler![
            pick_save_path,
            write_export_bytes,
            pick_open_json
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
