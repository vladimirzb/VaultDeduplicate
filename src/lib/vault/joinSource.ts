import { parseItemDate, type VaultItem } from "../openInBitwarden.ts";
import { recordIdentity, unmergedFields } from "./additionalData.ts";
import { getTotpStatus, type DuplicateEntry } from "./findDuplicates.ts";

export const extraFieldsWarning = "Extra fields won’t transfer";
export const passkeyWarning = "Contains passkeys";

export type JoinSource = {
  entry: DuplicateEntry;
  credentialsMatch: boolean;
  unmergedFields: ReturnType<typeof unmergedFields>;
  detailDifference?: string;
  differingFields: number;
  totp: "copy" | "identical" | "conflict" | "restricted" | null;
  passkeys: "copy" | "restricted" | null;
  information: string[];
  warnings: string[];
  urlWarnings: string[];
  transferBlock?: string;
};

export function getRevision(entry: DuplicateEntry): string | null {
  return parseItemDate(entry.item.revisionDate);
}

// Treat absent and empty values equally.
export function normalizeValue(value: unknown): unknown {
  if (value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)) {
    return null;
  }
  return value;
}

function areDifferent(a: unknown, b: unknown): boolean {
  return JSON.stringify(normalizeValue(a)) !== JSON.stringify(normalizeValue(b));
}

function usernameWarning(main: VaultItem, source: VaultItem) {
  const a = main.login?.username;
  const b = source.login?.username;
  if (!a?.trim() || !b?.trim()) return "Username comparison unavailable";
  if (a !== b) return "Different username";
}

function passwordWarning(main: VaultItem, source: VaultItem) {
  const a = main.login?.password;
  const b = source.login?.password;
  if (typeof a !== "string" || !a || typeof b !== "string" || !b) return "Password comparison unavailable";
  if (a !== b) return "Different password";
}

function totpAction(main: VaultItem, source: VaultItem, restricted: boolean): JoinSource["totp"] {
  const key = source.login?.totp;
  const status = getTotpStatus(key);
  if (status === "absent") return null;
  if (restricted || status === "invalid") return "restricted";
  if (getTotpStatus(main.login?.totp) === "absent") return "copy";
  return main.login?.totp === key ? "identical" : "conflict";
}

function compareAccess(main: VaultItem, source: VaultItem) {
  const username = usernameWarning(main, source);
  const password = passwordWarning(main, source);
  const differentAccess = areDifferent(main.organizationId, source.organizationId) ||
    areDifferent(main.collectionIds, source.collectionIds);
  const differentReprompt = areDifferent(main.reprompt, source.reprompt);
  const warnings: string[] = [];
  if (username) warnings.push(username);
  if (password) warnings.push(password);
  if (differentReprompt) warnings.push("Different password reprompt settings");

  // Website approval never authorizes moving keys across access boundaries.
  const restricted = differentAccess || differentReprompt || !!username;
  const totp = totpAction(main, source, restricted);
  const urlWarnings = [...warnings];
  if (totp) urlWarnings.push(totp === "conflict" ? "Different TOTP configuration" : "Contains TOTP");

  let passkeys: JoinSource["passkeys"] = null;
  if (source.login?.fido2Credentials?.length) {
    passkeys = restricted ? "restricted" : "copy";
    warnings.push(passkeyWarning);
    urlWarnings.push(passkeyWarning);
  }
  return { credentialsMatch: !password && !restricted, differentAccess, totp, passkeys, warnings, urlWarnings };
}

function compareDetails(main: VaultItem, source: VaultItem) {
  const notesDiffer = areDifferent(main.notes, source.notes);
  const fieldsDiffer = recordIdentity(main.fields ?? []) !== recordIdentity(source.fields ?? []);
  let detailDifference: string | undefined;
  if (notesDiffer && fieldsDiffer) detailDifference = "Notes and custom fields differ";
  else if (notesDiffer) detailDifference = "Notes differ";
  else if (fieldsDiffer) detailDifference = "Custom fields differ";
  const differingFields = fieldsDiffer ? source.fields?.length ?? 0 : 0;
  const information: string[] = [];
  if (areDifferent(main.folderId, source.folderId)) information.push("Different folder");
  if (areDifferent(main.favorite ?? false, source.favorite ?? false)) information.push("Different favorite status");
  return { information, detailDifference, differingFields };
}

// A missing date cannot establish that the source is older.
function revisionWarning(main: DuplicateEntry, source: DuplicateEntry) {
  const mainRevision = getRevision(main);
  const sourceRevision = getRevision(source);
  if (mainRevision === null || sourceRevision === null) return "Cannot compare modification dates";
  if (sourceRevision > mainRevision) return "Source item was modified more recently";
}

// Keep removal warnings separate from URL review and informational differences.
export function getWarnings(mainEntry: DuplicateEntry, sourceEntry: DuplicateEntry): JoinSource {
  const main = mainEntry.item;
  const source = sourceEntry.item;
  const { credentialsMatch, differentAccess, totp, passkeys, warnings, urlWarnings } = compareAccess(main, source);
  const { information, detailDifference, differingFields } = compareDetails(main, source);

  if (detailDifference) warnings.push(detailDifference);
  if (areDifferent(main.passwordHistory, source.passwordHistory)) warnings.push("Different password history");
  if (differentAccess) {
    const reason = "Different organization or collections";
    warnings.push(reason);
    urlWarnings.push(reason);
  }
  if (normalizeValue(source.attachments) !== null) warnings.push("Contains attachments");
  const fields = unmergedFields(main, source);
  if (fields.length) warnings.push(extraFieldsWarning);
  const revision = revisionWarning(mainEntry, sourceEntry);
  if (revision) warnings.push(revision);

  const result: JoinSource = {
    entry: sourceEntry, credentialsMatch, unmergedFields: fields, detailDifference,
    differingFields, totp, passkeys, information, warnings, urlWarnings,
  };
  if (areDifferent(main.login?.httpAuthenticationEnabled, source.login?.httpAuthenticationEnabled)) {
    result.credentialsMatch = false;
    result.transferBlock = "Different HTTP authentication settings. Keep the URL rules separate.";
    warnings.push(result.transferBlock);
  }
  return result;
}
