fn main() {
    let app = tauri_build::AppManifest::new().commands(&["decrypt_vault", "export_vault"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(app))
        .expect("Unable to configure Tauri app permissions");
}
