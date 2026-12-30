import {
  isEncryptedBitwardenVault, isValidId, parseVaultJson, VaultJsonError,
  type BitwardenVault, type DecryptedVault, type Result,
} from "../../electron/vault.ts";

export * from "../../electron/vault.ts";

// Public password for the bundled synthetic export only.
export const DEMO_PASSWORD = "Vault demo password";

export async function readEncryptedBitwardenExport(file: Blob): Promise<BitwardenVault> {
  let value: unknown;
  try {
    value = parseVaultJson(await file.text());
  } catch (error) {
    if (error instanceof VaultJsonError) throw error;
    // Parser exceptions can include input fragments. Only propagate a safe vault message.
    throw new VaultJsonError("Unable to read the JSON export.");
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
  const opened = await window.desktop.openItem(id).catch(() => false);
  if (!opened) alert("Unable to open Bitwarden.");
}
