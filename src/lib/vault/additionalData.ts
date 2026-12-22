import type { VaultItem, VaultUri } from "@/lib/openInBitwarden";

// These properties have explicit join rules or intentionally come from the kept login.
const itemFields = new Set([
  "id", "name", "type", "login", "folderId", "favorite", "notes", "fields",
  "passwordHistory", "reprompt", "organizationId", "collectionIds", "attachments",
  "creationDate", "revisionDate", "deletedDate",
]);
const loginFields = new Set(["username", "password", "uris", "totp", "fido2Credentials"]);
const urlFields = new Set(["uri", "match"]);

function extraFields(record: Record<string, unknown>, known: Set<string>) {
  return Object.entries(record).filter(([name]) => !known.has(name));
}

export function additionalData(item: VaultItem) {
  const fields = extraFields(item, itemFields);
  const login = extraFields(item.login ?? {}, loginFields);
  return fields.length || login.length ? { fields, login } : null;
}

function hasMissingFields(main: Record<string, unknown>, source: Record<string, unknown>, known: Set<string>) {
  return extraFields(source, known).some(([name, value]) =>
    !Object.hasOwn(main, name) || JSON.stringify(value) !== JSON.stringify(main[name])
  );
}

export function hasMissingData(main: VaultItem, source: VaultItem) {
  return hasMissingFields(main, source, itemFields) ||
    hasMissingFields(main.login ?? {}, source.login ?? {}, loginFields);
}

export function compatibleRecords(a: VaultUri, b: VaultUri) {
  return !hasMissingFields(a, b, urlFields) && !hasMissingFields(b, a, urlFields);
}
