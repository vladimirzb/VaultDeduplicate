mod vault_crypto;

use tauri::{Manager, RunEvent, WindowEvent};
use vault_crypto::{decrypt_vault, export_vault};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![decrypt_vault, export_vault])
        .on_window_event(|window, event| {
            if window.label() == "main"
                && let WindowEvent::CloseRequested { api, .. } = event
            {
                // The WebView decides against the current snapshot before destroying the window.
                api.prevent_close();
            }
        })
        .build(tauri::generate_context!())
        .expect("Unable to build the Tauri application")
        .run(|app, event| {
            if let RunEvent::ExitRequested { api, .. } = event
                && let Some(window) = app.get_webview_window("main")
            {
                // Route an app-level quit through the same guard as the window close button.
                api.prevent_exit();
                let _ = window.close();
            }
        });
}
