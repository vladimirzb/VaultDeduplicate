// Build release binaries without a separate Windows console window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    vault_deduplicate_lib::run()
}
