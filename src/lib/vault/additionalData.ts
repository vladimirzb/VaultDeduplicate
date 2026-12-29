import type { VaultItem, VaultUri } from "@/lib/openInBitwarden";

// These properties have explicit join rules or intentionally come from the kept login.
const itemFields = new Set([
  "id", "name", "type", "login", "folderId", "favorite", "notes", "fields",
  "passwordHistory", "reprompt", "organizationId", "collectionIds", "attachments",
  "creationDate", "revisionDate", "deletedDate", "archivedDate",
]);
const loginFields = new Set(["username", "password", "uris", "totp", "fido2Credentials", "httpAuthenticationEnabled"]);

function extraFields(record: Record<string, unknown>, known: Set<string>) {
  return Object.entries(record).filter(([name]) => !known.has(name));
}

export function additionalData(item: VaultItem) {
  // Property order is incidental. Preserve the order of arrays inside each field.
  function byName([a]: [string, unknown], [b]: [string, unknown]) {
    if (a === b) return 0;
    return a < b ? -1 : 1;
  }
  const fields = extraFields(item, itemFields).sort(byName);
  const login = extraFields(item.login ?? {}, loginFields).sort(byName);
  return fields.length || login.length ? { fields, login } : null;
}

function matchesField(record: Record<string, unknown>, [name, value]: [string, unknown]) {
  return Object.hasOwn(record, name) && JSON.stringify(value) === JSON.stringify(record[name]);
}

// Only the comparison uses sorted property names. Preserve array order and the full original record on export.
export function recordIdentity(value: unknown): string {
  return JSON.stringify(value, (_, part) => {
    if (!part || typeof part !== "object" || Array.isArray(part)) return part;
    return Object.fromEntries(Object.keys(part).sort().map(key => [key, part[key]]));
  });
}

export function unmergedFields(main: VaultItem, source: VaultItem) {
  const login = main.login ?? {};
  // Only field names and comparison results belong in the warning.
  return [
    ...extraFields(source, itemFields)
      .filter(field => !matchesField(main, field))
      .map(([name]) => ({ path: `item.${name}`, missing: !Object.hasOwn(main, name) })),
    ...extraFields(source.login ?? {}, loginFields)
      .filter(field => !matchesField(login, field))
      .map(([name]) => ({ path: `login.${name}`, missing: !Object.hasOwn(login, name) })),
  ];
}

export function urlIdentity(record: VaultUri) {
  return recordIdentity({ ...record, match: record.match ?? null });
}

export function compatibleRecords(a: VaultUri, b: VaultUri) {
  return a === b || urlIdentity(a) === urlIdentity(b);
}
