import {
  isEncryptedBitwardenVault, isValidId, MAX_IMPORT_BYTES,
  type BitwardenVault, type DecryptedVault, type Result,
} from "../../electron/vault.ts";

export * from "../../electron/vault.ts";

// Public password for the bundled synthetic export only.
export const DEMO_PASSWORD = "Vault demo password";

export async function readEncryptedBitwardenExport(file: Pick<File, "size" | "text">): Promise<BitwardenVault> {
  if (file.size > MAX_IMPORT_BYTES) {
    throw new Error("Choose a Bitwarden export that is no larger than 32 MiB.");
  }

  let value: unknown;
  try {
    value = JSON.parse(await file.text());
  } catch {
    throw new Error("Unable to read the JSON export.");
  }
  if (!isEncryptedBitwardenVault(value)) {
    throw new Error("Choose a password-protected Bitwarden JSON export.");
  }
  return value;
}

async function unwrap<T>(operation: Promise<Result<T>>): Promise<T> {
  const result = await operation;
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

export async function decryptBitwarden(vault: BitwardenVault, password: string): Promise<unknown> {
  const plaintext = await unwrap(window.desktop.decrypt(JSON.stringify(vault), password));
  return JSON.parse(plaintext);
}

export function exportBitwarden(vault: DecryptedVault, password: string): Promise<boolean> {
  return unwrap(window.desktop.exportVault(JSON.stringify(vault), password));
}

export async function openInBitwarden(id: unknown) {
  if (!isValidId(id)) return;
  if (!await window.desktop.openItem(id)) alert("Unable to open Bitwarden.");
}
