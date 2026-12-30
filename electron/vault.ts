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
  uris?: VaultUri[] | null;
  httpAuthenticationEnabled?: boolean | null;
  totp?: string | null;
  fido2Credentials?: Record<string, unknown>[] | null;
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
  archivedDate?: string | null;
  collectionIds?: string[] | null;
  login?: VaultLogin | null;
  fields?: { name?: string | null; value?: string | null; type?: number | null; [key: string]: unknown }[] | null;
  passwordHistory?: unknown[] | null;
  [key: string]: unknown;
};

// Complete decrypted Bitwarden JSON.
export type DecryptedVault = {
  encrypted?: boolean;
  folders?: unknown[];
  collections?: unknown[];
  items: VaultItem[];
  [key: string]: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Only fixed messages from these checks may be shown to the user.
export class VaultJsonError extends Error {}

// Compare the written decimal values, allowing equivalent spellings like 1.20 and 12e-1.
function decimalKey(text: string) {
  const [mantissa, exponent = "0"] = text.toLowerCase().split("e");
  const [whole, fraction = ""] = mantissa.replace("-", "").split(".");
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return "0";
  let end = digits.length;
  while (digits[end - 1] === "0") end--;
  return digits.slice(0, end) + "e" + (Number(exponent) - fraction.length + digits.length - end);
}

export function parseVaultJson(json: string): unknown {
  let members = 0;
  const parsed = JSON.parse(json, (_key, value: unknown, context?: { source?: string }) => {
    if (isRecord(value)) members += Object.keys(value).length;
    if (typeof value === "number") {
      const token = context?.source;
      if (!token || !Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)) ||
          (token !== String(value) && decimalKey(token) !== decimalKey(String(value)))) {
        throw new VaultJsonError("This vault contains a number that cannot be safely preserved. No changes were made.");
      }
    }
    return value;
  });

  // Every colon outside strings marks a property. JSON.parse drops earlier copies of duplicate keys.
  let quoted = false;
  for (const [token] of json.matchAll(/\\.|[":]/g)) {
    if (token === '"') quoted = !quoted;
    else if (token === ":" && !quoted) members--;
  }
  if (members !== 0) throw new VaultJsonError("This file contains duplicate JSON property names. No changes were made.");
  return parsed;
}

function isNullableString(value: unknown): boolean {
  return value == null || typeof value === "string";
}

function isNullableInteger(value: unknown): boolean {
  return value == null || (typeof value === "number" && Number.isSafeInteger(value));
}

const utcTimestampLength = "YYYY-MM-DDTHH:mm:ss.sssZ".length;
const millisecondDigits = 3;

// Require a time zone so a local clock setting cannot change which source is newer.
export function parseItemDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):\d{2}:\d{2}(?:\.(\d+))?(?:Z|[+-]\d{2}:?\d{2})$/i.exec(value);
  if (!match) return null;
  const [, day, fraction = ""] = match;
  // Check the calendar day before applying the offset. Date.parse rolls February 30 into March.
  if (!new Date(day).toJSON()?.startsWith(day)) return null;
  const utc = new Date(value).toJSON();
  if (!utc || utc.length !== utcTimestampLength) return null;
  // Sort as UTC text, preserving Bitwarden's fractional digits beyond milliseconds.
  return utc.slice(0, -1) + fraction.slice(millisecondDigits).replace(/0+$/, "");
}

export function isEncryptedBitwardenVault(value: unknown): value is BitwardenVault {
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

function records(value: unknown, valid: (record: Record<string, unknown>) => boolean): boolean {
  return Array.isArray(value) && value.every(record => isRecord(record) && valid(record));
}

function isFolder(record: Record<string, unknown>): boolean {
  return isNullableString(record.id) && isNullableString(record.name);
}

function isVaultLogin(value: unknown): boolean {
  return (
    isRecord(value) &&
    ["username", "password", "totp"].every((key) => isNullableString(value[key])) &&
    (value.httpAuthenticationEnabled == null || typeof value.httpAuthenticationEnabled === "boolean") &&
    (value.uris == null || records(value.uris, url => isNullableString(url.uri) && isNullableInteger(url.match))) &&
    (value.fido2Credentials == null || records(value.fido2Credentials, key => isNullableString(key.credentialId)))
  );
}

function isNullableStringArray(value: unknown) {
  return value == null || (Array.isArray(value) && value.every(id => typeof id === "string"));
}

function isVaultItem(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    typeof value.type === "number" &&
    Number.isSafeInteger(value.type) &&
    ["id", "folderId", "organizationId", "notes", "revisionDate", "creationDate", "deletedDate"]
      .every((key) => isNullableString(value[key])) &&
    isNullableInteger(value.reprompt) &&
    isNullableStringArray(value.collectionIds) &&
    (value.favorite == null || typeof value.favorite === "boolean") &&
    (value.login == null || isVaultLogin(value.login)) &&
    (value.fields == null || records(value.fields, field =>
      isNullableString(field.name) && isNullableString(field.value) &&
      isNullableInteger(field.type) && isNullableInteger(field.linkedId))) &&
    (value.passwordHistory == null || records(value.passwordHistory, entry =>
      isNullableString(entry.password) && isNullableString(entry.lastUsedDate)))
  );
}

// Report positions only. Names, URLs and other values may be sensitive.
export function vaultStructureError(value: unknown): string | undefined {
  if (!isRecord(value) || (value.encrypted !== undefined && value.encrypted !== false) || !Array.isArray(value.items)) {
    return "Invalid vault structure. Expected a list of items.";
  }
  if (value.folders !== undefined && !records(value.folders, isFolder)) return "Invalid folder record.";
  if (value.collections !== undefined && !records(value.collections, isFolder)) return "Invalid shared folder record.";
  for (const [index, item] of value.items.entries()) {
    if (!isVaultItem(item)) return `Invalid record in item ${index + 1}. Check the original Bitwarden export.`;
    if (item.archivedDate != null && parseItemDate(item.archivedDate) === null) {
      return `Invalid archive date in item ${index + 1}. Check the original Bitwarden export.`;
    }
  }
}

export function isDecryptedVault(value: unknown): value is DecryptedVault {
  return vaultStructureError(value) === undefined;
}

// The export dialog lists exactly the defaults inserted into the encrypted file.
export function missingExportFields(vault: DecryptedVault) {
  return {
    ...(vault.encrypted === undefined && { encrypted: false }),
    ...(vault.folders === undefined && { folders: [] }),
  };
}

export function isValidId(id: unknown): id is string {
  return (
    typeof id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  );
}

export const MIN_EXPORT_PASSWORD_LENGTH = 15;
export const MAX_PASSWORD_BYTES = 4096;

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

// Serializing once at the boundary preserves arbitrary JSON fields across isolated worlds.
export interface Desktop {
  decrypt(json: string, password: string): Promise<Result<string>>;
  exportVault(json: string, password: string): Promise<Result<boolean>>;
  openItem(id: string): Promise<boolean>;
  setZoom(percent: number): void;
}
