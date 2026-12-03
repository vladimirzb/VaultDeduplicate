use bitwarden_crypto::{
    EncString, Kdf, KeyDecryptable, KeyEncryptable, PinKey, generate_random_bytes,
};
use bitwarden_encoding::B64;
use serde::Deserialize;
use serde_json::{Value, json};
use std::io::{ErrorKind, Write};
use std::num::NonZeroU32;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::WebviewWindow;
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;
use zeroize::Zeroizing;

// Bitwarden type 2 uses AES-256-CBC with HMAC-SHA256.
const AUTHENTICATED_ENCRYPTION_PREFIX: &str = "2.";
// Match the WebView's file-size limit. Also bound individual IPC inputs.
const MAX_EXPORT_BYTES: usize = 32 * 1024 * 1024;
const MAX_PASSWORD_BYTES: usize = 4096;
static CRYPTO_BUSY: AtomicBool = AtomicBool::new(false);

// Hold the permit on the worker so cancellation of the IPC future cannot release it early.
struct CryptoOperation<'a>(&'a AtomicBool);

impl<'a> CryptoOperation<'a> {
    fn try_start(busy: &'a AtomicBool) -> Result<Self, String> {
        busy.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| "Another vault operation is in progress")?;
        Ok(Self(busy))
    }
}

impl Drop for CryptoOperation<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

// Structure of the password-protected encrypted JSON exported by Bitwarden.
// Serde maps the original camelCase JSON properties to Rust's snake_case.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncryptedJsonVault {
    encrypted: bool,
    password_protected: bool,
    salt: String,
    kdf_type: u32,
    kdf_iterations: u32,
    kdf_memory: Option<u32>,
    kdf_parallelism: Option<u32>,

    #[serde(rename = "encKeyValidation_DO_NOT_EDIT")]
    enc_key_validation: String,

    data: String,
}

// Obtain the key derivation algorithm and its parameters from the JSON.
fn get_kdf_configuration(vault: &EncryptedJsonVault) -> Result<Kdf, String> {
    // Bitwarden requires non-zero KDF parameters.
    let iterations = NonZeroU32::new(vault.kdf_iterations).ok_or("Invalid KDF iterations")?;

    match vault.kdf_type {
        // PBKDF2
        0 if iterations.get() <= 2_000_000 => Ok(Kdf::PBKDF2 { iterations }),
        0 => Err("PBKDF2 parameters exceed the import limits".into()),

        // Argon2id
        1 => {
            let memory = vault
                .kdf_memory
                .and_then(NonZeroU32::new)
                .ok_or("Invalid KDF memory")?;

            let parallelism = vault
                .kdf_parallelism
                .and_then(NonZeroU32::new)
                .ok_or("Invalid KDF parallelism")?;

            // Prevent excessive CPU and RAM usage from malicious JSON files.
            // The combined limit bounds memory passes as well as peak memory.
            if iterations.get() > 10
                || memory.get() > 256
                || parallelism.get() > 8
                || memory.get().saturating_mul(iterations.get()) > 1024
            {
                return Err("Argon2id parameters exceed the import limits".into());
            }

            Ok(Kdf::Argon2id {
                iterations,
                memory,
                parallelism,
            })
        }

        _ => Err("Unsupported KDF parameters".into()),
    }
}

// Bitwarden derives the key from the export password and the original salt string's UTF-8 bytes.
fn derive_export_key(password: &str, salt: &str, kdf: &Kdf) -> Result<PinKey, String> {
    PinKey::derive(password.as_bytes(), salt.as_bytes(), kdf)
        .map_err(|_| "Key derivation failed".into())
}

// Validate the export format, verify the derived key and decrypt the vault.
fn decrypt(vault: EncryptedJsonVault, password: &str) -> Result<Zeroizing<String>, String> {
    if vault.data.len() > MAX_EXPORT_BYTES
        || vault.salt.len() > 1024
        || vault.enc_key_validation.len() > 4096
        || password.len() > MAX_PASSWORD_BYTES
    {
        return Err("The encrypted export or its password exceeds the import limits".into());
    }

    // Only support password-protected encrypted exports.
    if !vault.encrypted || !vault.password_protected {
        return Err("Unsupported Bitwarden export".into());
    }

    if vault.salt.is_empty()
        || !vault.data.starts_with(AUTHENTICATED_ENCRYPTION_PREFIX)
        || !vault
            .enc_key_validation
            .starts_with(AUTHENTICATED_ENCRYPTION_PREFIX)
    {
        return Err("Invalid encryption format".into());
    }

    let kdf = get_kdf_configuration(&vault)?;
    let key = derive_export_key(password, &vault.salt, &kdf)?;

    // Parse the encrypted validation string into Bitwarden's EncString type.
    let validation: EncString = vault
        .enc_key_validation
        .parse()
        .map_err(|_| "Invalid validation string")?;

    // Verify the derived key by decrypting the validation string.
    // The decrypted validation value itself is not needed.
    let _: String = validation
        .decrypt_with_key(&key)
        .map_err(|_| "Incorrect password or corrupted file")?;

    // Parse and decrypt the actual vault contents.
    let encrypted: EncString = vault.data.parse().map_err(|_| "Invalid encrypted data")?;

    let decrypted: String = encrypted
        .decrypt_with_key(&key)
        .map_err(|_| "Decryption failed")?;

    // Overwrite this plaintext string buffer when the wrapper is dropped.
    return Ok(Zeroizing::new(decrypted));
}

// Tauri command invoked from TypeScript.
// Returns the complete decrypted JSON vault.
#[tauri::command]
pub async fn decrypt_vault(vault: EncryptedJsonVault, password: String) -> Result<Value, String> {
    // Overwrite the owned Rust password buffer when dropped.
    let password = Zeroizing::new(password);
    let operation = CryptoOperation::try_start(&CRYPTO_BUSY)?;

    // Run expensive cryptographic operations on a blocking worker thread.
    tauri::async_runtime::spawn_blocking(move || {
        let _operation = operation;
        decrypt_json(vault, password.as_str())
    })
    .await
    .map_err(|_| "Decryption task failed")?
}

fn decrypt_json(vault: EncryptedJsonVault, password: &str) -> Result<Value, String> {
    let decrypted = decrypt(vault, password)?;
    // A generic JSON value preserves all properties in the decrypted payload.
    serde_json::from_str(decrypted.as_str()).map_err(|_| "Invalid decrypted vault".into())
}

// Argon2id parameters for new encrypted exports.
const KDF_ITERATIONS: u32 = 6;
const KDF_MEMORY: u32 = 32;
const KDF_PARALLELISM: u32 = 4;

fn get_export_kdf_configuration() -> Kdf {
    Kdf::Argon2id {
        iterations: NonZeroU32::new(KDF_ITERATIONS).unwrap(),
        memory: NonZeroU32::new(KDF_MEMORY).unwrap(),
        parallelism: NonZeroU32::new(KDF_PARALLELISM).unwrap(),
    }
}

// Validate the decrypted JSON while preserving its properties.
fn validate_vault(vault: &mut Value) -> Result<(), String> {
    let object = vault.as_object_mut().ok_or("Invalid vault format")?;

    if !object.get("items").is_some_and(Value::is_array) {
        return Err("Invalid vault items".into());
    }

    if !matches!(object.get("encrypted"), None | Some(Value::Bool(false))) {
        return Err("Expected a decrypted vault".into());
    }

    match object.get("folders") {
        Some(Value::Array(_)) => {}

        None => {
            object.insert("folders".into(), json!([]));
        }

        _ => {
            return Err("Invalid vault folders".into());
        }
    }

    object.insert("encrypted".into(), Value::Bool(false));

    return Ok(());
}

// Encrypt the complete vault using Bitwarden's export format.
fn validate_export_password(password: &str) -> Result<(), String> {
    if password.len() > MAX_PASSWORD_BYTES
        || password.trim().is_empty()
        || password.chars().count() < 15
    {
        return Err(
            "Choose an export password of at least 15 characters and at most 4096 bytes".into(),
        );
    }
    Ok(())
}

fn encrypt(mut vault: Value, password: &str) -> Result<Value, String> {
    validate_vault(&mut vault)?;

    // Generate a fresh random salt for each export.
    let salt_bytes = generate_random_bytes::<[u8; 16]>();

    let salt = B64::from(salt_bytes.as_slice()).to_string();

    let kdf = get_export_kdf_configuration();
    let key = derive_export_key(password, &salt, &kdf)?;

    // Encrypt a random UUID for password validation.
    let validation: EncString = Uuid::new_v4()
        .to_string()
        .encrypt_with_key(&key)
        .map_err(|_| "Validation encryption failed")?;

    // Serialize every retained property of the working vault.
    let serialized_vault =
        serde_json::to_string(&vault).map_err(|_| "Unable to serialize vault")?;
    drop(vault);

    // Encrypt the complete serialized JSON.
    let data: EncString = serialized_vault
        .encrypt_with_key(&key)
        .map_err(|_| "Vault encryption failed")?;

    let validation = validation.to_string();
    let data = data.to_string();

    // Match the authenticated encryption format expected on import.
    if !validation.starts_with(AUTHENTICATED_ENCRYPTION_PREFIX)
        || !data.starts_with(AUTHENTICATED_ENCRYPTION_PREFIX)
    {
        return Err("Unsupported encryption format".into());
    }

    // Construct the password-protected Bitwarden JSON envelope.
    return Ok(json!({
        "encrypted": true,
        "passwordProtected": true,
        "salt": salt,
        "kdfType": 1,
        "kdfIterations": KDF_ITERATIONS,
        "kdfMemory": KDF_MEMORY,
        "kdfParallelism": KDF_PARALLELISM,
        "encKeyValidation_DO_NOT_EDIT": validation,
        "data": data
    }));
}

fn write_encrypted_export(path: &Path, payload: &Value) -> Result<(), String> {
    let parent = path.parent().ok_or("Choose a destination for the export")?;
    let mut temporary = tempfile::Builder::new()
        .prefix(".vault-deduplicate-")
        .suffix(".tmp")
        .tempfile_in(parent)
        .map_err(|_| "Unable to create the encrypted export at the chosen destination")?;

    serde_json::to_writer_pretty(temporary.as_file_mut(), payload)
        .map_err(|_| "Unable to write the encrypted export")?;
    temporary
        .write_all(b"\n")
        .map_err(|_| "Unable to finish writing the encrypted export")?;
    let size = temporary
        .as_file()
        .metadata()
        .map_err(|_| "Unable to check the encrypted export size")?
        .len();
    if size > MAX_EXPORT_BYTES as u64 {
        return Err("The encrypted export exceeds the 32 MiB import limit".into());
    }
    temporary
        .as_file()
        .sync_all()
        .map_err(|_| "Unable to sync the encrypted export")?;

    temporary.persist_noclobber(path).map_err(|failure| {
        if failure.error.kind() == ErrorKind::AlreadyExists {
            "A file already exists at this destination. Choose a new filename."
        } else {
            "Unable to finish saving the encrypted export at the chosen destination"
        }
    })?;
    Ok(())
}

// The renderer supplies the vault and password. Only the native dialog supplies a path.
#[tauri::command]
pub async fn export_vault(
    window: WebviewWindow,
    vault: Value,
    password: String,
) -> Result<bool, String> {
    let password = Zeroizing::new(password);
    validate_export_password(password.as_str())?;
    let operation = CryptoOperation::try_start(&CRYPTO_BUSY)?;

    tauri::async_runtime::spawn_blocking(move || {
        let _operation = operation;
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let destination = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("Export encrypted Bitwarden vault")
            .set_file_name(format!("vault-deduplicated-{timestamp}.json"))
            .add_filter("Bitwarden JSON", &["json"])
            .blocking_save_file();
        let Some(destination) = destination else {
            return Ok(false);
        };
        let path = destination
            .into_path()
            .map_err(|_| "Choose a local file for the export")?;
        if !path
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
        {
            return Err("Choose a filename ending in .json.".into());
        }

        let encrypted = encrypt(vault, password.as_str())?;
        write_encrypted_export(&path, &encrypted)?;
        Ok(true)
    })
    .await
    .map_err(|_| "Export task failed")?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encryption_round_trip() {
        let vault = json!({
            "encrypted": false,
            "folders": [],
            "items": [
                {
                    "id": "e80fc26e-86bb-4b0b-b8a1-04e29ced7983",
                    "name": "Test login",
                    "type": 1,
                    "login": {
                        "username": "test@example.com",
                        "password": "SyntheticTestPassword",
                        "uris": [
                            {
                                "uri": "https://example.com",
                                "match": null
                            }
                        ]
                    },
                    "customProperty": "Preserve this"
                }
            ]
        });

        let password = "SyntheticExportPassword123!";

        let encrypted = encrypt(vault.clone(), password).unwrap();

        let encrypted_vault: EncryptedJsonVault = serde_json::from_value(encrypted).unwrap();

        let decrypted = decrypt_json(encrypted_vault, password).unwrap();

        assert_eq!(vault, decrypted);
    }

    // Fixed PBKDF2/HKDF/AES-CBC/HMAC fixture generated with Node's crypto APIs,
    // independently of the Bitwarden and application Rust code.
    fn pbkdf2_fixture() -> EncryptedJsonVault {
        serde_json::from_str(r#"{"encrypted":true,"passwordProtected":true,"salt":"c3ludGhldGljLXNhbHQ=","kdfType":0,"kdfIterations":5000,"encKeyValidation_DO_NOT_EDIT":"2.EBAQEBAQEBAQEBAQEBAQEA==|WA5blrCEFEgn5wzheFnqd3m8INJvyw247f7cETBRB5GVDwyCNapa7xv0nAED5jg7|zRiaA8Rz3JpB6k1WR4N3U2R7TAnPvFVlgBp859kKEdo=","data":"2.ICAgICAgICAgICAgICAgIA==|F20R0fxeYhR4jQ8+U8hS2C/sNassrrLnMpvwjinBm4nuNJB/XCmiUL0rCx5xvsSm1elqXCfRJZJgKsHvnrQsEPBm5cJS06EI/yojVY9rjKSFiFoohpmcGTx4dgGD8lFcG2Dkqu6Yk8lFbQZT9rvssHlzuvXVtCC6SsqOjr86CLX4H4Mz3Dkk2jXknFIRt0XchTvcpyRLBK/T7t2YKXsJh5ylYygNtU8Mu5CERVosHQ5op0RkE+p6EYtSVXRrQuvKH+mRpnukXAHiaIMqc3moVxzR1RP9RMVD9Bg+sk+pWBJm1qldgJ2rP4cPerD4hpiwc16Xo6UrDoD/vMl2NBhpyZ6/phpcmyWPN8SlvmIn8J4AR3ydGU8gfSwuyd9s0aeoeSyZxXJbqXWwQDeTcQLFdigUOoSjU2qSEjYjj7RmgZGb7Sd7Oz2QqRrzPVBsIMfwEgf0RF8xRfUqXB6PY7Xfn6WqlDK6cEzk0JMt6p1H5td93dJTv7zAUOYHpnMqnz0c|bjjpHGTZkck2m04j7Q6A5+KBeCuFE5R3n/VRLc14ryc="}"#).unwrap()
    }

    #[test]
    fn decrypts_pbkdf2_export() {
        let expected: Value = serde_json::from_str(
            r#"{
    "encrypted": false,
    "folders": [
        {
            "id": "00000000-0000-4000-8000-000000000006",
            "name": "Synthetic Folder"
        }
    ],
    "items": [
        {
            "id": "00000000-0000-4000-8000-000000000001",
            "type": 1,
            "name": "Synthetic login",
            "notes": "Café Ω",
            "login": {
                "username": "demo@example.com",
                "password": "synthetic-demo-password",
                "uris": [
                    {
                        "uri": "https://example.com",
                        "match": 3
                    }
                ]
            },
            "syntheticMetadata": {
                "preserve": true
            }
        }
    ]
}"#,
        )
        .unwrap();
        let actual = decrypt_json(pbkdf2_fixture(), "Synthetic import password").unwrap();
        assert_eq!(actual, expected);
    }

    #[test]
    fn rejects_wrong_password_and_corrupted_payload() {
        let result = decrypt_json(pbkdf2_fixture(), "IncorrectTestPassword");
        assert_eq!(result.unwrap_err(), "Incorrect password or corrupted file");

        let mut damaged = pbkdf2_fixture();
        damaged.data.replace_range(2..3, "A");
        assert!(decrypt_json(damaged, "Synthetic import password").is_err());
    }

    #[test]
    fn enforces_export_password_bounds() {
        assert!(validate_export_password("").is_err());
        assert!(validate_export_password("fourteen chars").is_err());
        assert!(validate_export_password(&"x".repeat(MAX_PASSWORD_BYTES + 1)).is_err());
        assert!(validate_export_password("Synthetic export password").is_ok());
    }

    #[test]
    fn rejects_excessive_kdf_and_inputs_before_deriving_keys() {
        let mut vault = pbkdf2_fixture();
        vault.kdf_iterations = 2_000_000;
        assert!(get_kdf_configuration(&vault).is_ok());
        vault.kdf_iterations += 1;
        assert_eq!(
            get_kdf_configuration(&vault).err().unwrap(),
            "PBKDF2 parameters exceed the import limits"
        );

        vault.kdf_type = 1;
        vault.kdf_iterations = 4;
        vault.kdf_memory = Some(256);
        vault.kdf_parallelism = Some(8);
        assert!(get_kdf_configuration(&vault).is_ok());
        vault.kdf_iterations += 1;
        assert_eq!(
            get_kdf_configuration(&vault).err().unwrap(),
            "Argon2id parameters exceed the import limits"
        );

        vault.salt = "x".repeat(1025);
        assert_eq!(
            decrypt_json(vault, "Synthetic import password").unwrap_err(),
            "The encrypted export or its password exceeds the import limits"
        );
    }

    #[test]
    fn permits_only_one_crypto_operation_and_releases_on_drop() {
        let busy = AtomicBool::new(false);
        let first = CryptoOperation::try_start(&busy).unwrap();
        assert!(CryptoOperation::try_start(&busy).is_err());
        drop(first);
        assert!(CryptoOperation::try_start(&busy).is_ok());
    }

    #[test]
    fn writes_encrypted_export_without_replacing_an_existing_file() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("export.json");
        let payload = json!({ "encrypted": true, "data": "2.synthetic" });
        write_encrypted_export(&path, &payload).unwrap();

        let saved: Value = serde_json::from_reader(std::fs::File::open(&path).unwrap()).unwrap();
        assert_eq!(saved, payload);
        assert_eq!(directory.path().read_dir().unwrap().count(), 1);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);

            let symlink = directory.path().join("link.json");
            std::os::unix::fs::symlink(&path, &symlink).unwrap();
            assert!(write_encrypted_export(&symlink, &json!({ "data": "changed" })).is_err());
            assert!(std::fs::symlink_metadata(symlink).unwrap().is_symlink());
        }

        assert!(write_encrypted_export(&path, &json!({ "data": "changed" })).is_err());
        let unchanged: Value =
            serde_json::from_reader(std::fs::File::open(&path).unwrap()).unwrap();
        assert_eq!(unchanged, payload);
    }

    #[test]
    fn failed_export_does_not_leave_a_partial_destination() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("export.json");
        let oversized = json!({ "encrypted": true, "data": "x".repeat(MAX_EXPORT_BYTES) });
        assert!(write_encrypted_export(&path, &oversized).is_err());
        assert!(!path.exists());
        assert_eq!(directory.path().read_dir().unwrap().count(), 0);
    }
}
