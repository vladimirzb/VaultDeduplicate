import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";

// Password-protected encrypted Bitwarden export.
export type BitwardenVault = {
  encrypted: true;
  passwordProtected: true;
  salt: string;
  kdfType: number;
  kdfIterations: number;
  kdfMemory?: number | null;
  kdfParallelism?: number | null;
  encKeyValidation_DO_NOT_EDIT: string;
  data: string;
};

// URL associated with a login item.
export type VaultUri = {
  uri?: string | null;
  match?: number | null;
  [key: string]: unknown;
};

// Login information.
export type VaultLogin = {
  username?: string | null;
  password?: string | null;
  uris?: (VaultUri | null)[] | null;
  totp?: string | null;
  fido2Credentials?: unknown[] | null;
  [key: string]: unknown;
};

// Individual item inside the decrypted vault.
export type VaultItem = {
  id?: string | null;
  name: string;
  type: number;
  folderId?: string | null;
  favorite?: boolean | null;
  notes?: string | null;
  revisionDate?: string | null;
  creationDate?: string | null;
  deletedDate?: string | null;
  login?: VaultLogin | null;
  fields?: unknown[] | null;
  passwordHistory?: unknown[] | null;
  [key: string]: unknown;
};

// Complete decrypted Bitwarden JSON.
export type DecryptedVault = {
  encrypted?: boolean;
  folders?: unknown[];
  items: VaultItem[];
  [key: string]: unknown;
};

export const MAX_IMPORT_BYTES = 32 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNullableString(value: unknown): boolean {
  return value == null || typeof value === "string";
}

function isNullableInteger(value: unknown): boolean {
  return value == null || (typeof value === "number" && Number.isSafeInteger(value));
}

function isEncryptedBitwardenVault(value: unknown): value is BitwardenVault {
  return (
    isRecord(value) &&
    value.encrypted === true &&
    value.passwordProtected === true &&
    typeof value.salt === "string" &&
    value.salt.length > 0 &&
    typeof value.kdfType === "number" &&
    Number.isSafeInteger(value.kdfType) &&
    typeof value.kdfIterations === "number" &&
    Number.isSafeInteger(value.kdfIterations) &&
    isNullableInteger(value.kdfMemory) &&
    isNullableInteger(value.kdfParallelism) &&
    typeof value.encKeyValidation_DO_NOT_EDIT === "string" &&
    typeof value.data === "string"
  );
}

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

function isVaultUri(value: unknown): boolean {
  return value === null || (
    isRecord(value) && isNullableString(value.uri) && isNullableInteger(value.match)
  );
}

function isVaultLogin(value: unknown): boolean {
  return (
    isRecord(value) &&
    ["username", "password", "totp"].every((key) => isNullableString(value[key])) &&
    (value.uris == null || (Array.isArray(value.uris) && value.uris.every(isVaultUri))) &&
    (value.fido2Credentials == null || Array.isArray(value.fido2Credentials))
  );
}

function isVaultItem(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    typeof value.type === "number" &&
    Number.isSafeInteger(value.type) &&
    ["id", "folderId", "notes", "revisionDate", "creationDate", "deletedDate"]
      .every((key) => isNullableString(value[key])) &&
    (value.favorite == null || typeof value.favorite === "boolean") &&
    (value.login == null || isVaultLogin(value.login)) &&
    (value.fields == null || Array.isArray(value.fields)) &&
    (value.passwordHistory == null || Array.isArray(value.passwordHistory))
  );
}

// Guard fields used by the application without rebuilding or dropping unknown properties.
export function isDecryptedVault(value: unknown): value is DecryptedVault {
  return (
    isRecord(value) &&
    (value.encrypted === undefined || value.encrypted === false) &&
    (value.folders === undefined || Array.isArray(value.folders)) &&
    Array.isArray(value.items) &&
    value.items.every(isVaultItem)
  );
}

export function decryptBitwarden(
  vault: BitwardenVault,
  password: string
): Promise<unknown> {
  return invoke("decrypt_vault", { vault, password });
}

export function exportBitwarden(
  vault: DecryptedVault,
  password: string
): Promise<boolean> {
  return invoke("export_vault", { vault, password });
}

export function isValidId(id: unknown): id is string {
  return (
    typeof id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  );
}

export async function openInBitwarden(id: unknown) {
  if (!isValidId(id)) {
    return;
  }

  try {
    await openUrl(
      `https://vault.bitwarden.com/#/vault?itemId=${id}&action=view`
    );
  } catch {
    alert("Unable to open Bitwarden");
  }
}
