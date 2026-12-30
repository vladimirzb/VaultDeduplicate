import { parseItemDate, type VaultItem, type VaultLogin } from "../openInBitwarden.ts";
import { additionalData, recordIdentity } from "./additionalData.ts";
import type { FieldComparison } from "./applyJoin.ts";
import { backupLabel, type CellValue } from "./compareLogins.ts";
import { parseHttpUrl } from "./findDuplicates.ts";
import { formatItemDate, getMatchType } from "./joinDuplicates.ts";

const fieldTypes = ["Text", "Hidden", "Boolean", "Linked"];
const linkedFieldIds = { username: 100, password: 101 };
const itemType = { login: 1, card: 3, identity: 4, sshKey: 5 };

type FieldRow = { keptIndex?: number; sourceIndex?: number; status: FieldComparison["status"] | "kept" };

export function customFieldRows(main: VaultItem, source: VaultItem, comparisons?: FieldComparison[]) {
  const kept = (main.fields ?? []).map(recordIdentity);
  const remaining = new Set(kept.keys());
  function reserveMatch(identity: string) {
    for (const index of remaining) {
      if (kept[index] !== identity) continue;
      remaining.delete(index);
      return index;
    }
  }

  const rows = (source.fields ?? []).map<FieldRow>((field, sourceIndex) => {
    const status = comparisons?.[sourceIndex]?.status ?? "matches";
    const keptIndex = status === "matches" || status === "unavailable"
      ? reserveMatch(recordIdentity(field)) : undefined;
    return { keptIndex, sourceIndex, status };
  });
  // Reserve exact matches before pairing a conflict with the same name or an earlier numbered copy.
  for (const [i, row] of rows.entries()) {
    if (row.keptIndex !== undefined) continue;
    const owner = comparisons?.[i]?.keptIndex;
    if (owner !== undefined && remaining.delete(owner)) row.keptIndex = owner;
    else if (row.status === "matches") row.status = "shared";
  }
  for (const keptIndex of remaining) rows.push({ keptIndex, status: "kept" });
  return rows;
}

function linkedFieldName(id: unknown) {
  if (id === linkedFieldIds.username) return "Username";
  if (id === linkedFieldIds.password) return "Password";
  return `ID ${id}`;
}

export function customFieldValues(item: VaultItem): CellValue[] {
  return (item.fields ?? []).map((field, i) => {
    const type = backupLabel(field) ?? fieldTypes[field.type ?? -1] ?? "Unknown";
    const link = field.linkedId != null && `Linked to ${linkedFieldName(field.linkedId)}`;
    const named = field.name?.trim();
    const label = `${named ? "Field" : "Unnamed field"} ${i + 1} · ${type}`;
    const detail = [named && field.name, field.value, link].filter(Boolean).join(" · ");
    return { label, id: detail ? `field-${i}` : undefined, detail };
  });
}

export function itemDetails(item: VaultItem) {
  const rows: { name: string; values: CellValue[] }[] = [];
  function add(name: string, value: CellValue | CellValue[]) {
    const values = Array.isArray(value) ? value : [value];
    if (values.length) rows.push({ name, values });
  }
  function masked(name: string, detail: unknown) {
    if (typeof detail === "string" && detail) add(name, { id: name, label: "••••••••", detail });
  }

  function loginDetails(login: VaultLogin) {
    if (login.username) add("Username", { label: login.username });
    masked("Password", login.password);
    masked("TOTP", login.totp);
    const passkeys = login.fido2Credentials ?? [];
    add(passkeys.length > 1 ? "Passkeys" : "Passkey", passkeys.map((key, i) => ({
      id: `passkey-${i}`, label: passkeys.length > 1 ? `Passkey ${i + 1}` : "••••••••", detail: key,
    })));
    const urls = login.uris ?? [];
    add(urls.length > 1 ? "URLs" : "URL", urls.map(({ uri, match }, i) => {
      const rule = getMatchType(match ?? null);
      if (!uri) return { label: `Empty URL · ${rule}` };
      const host = parseHttpUrl(uri)?.hostname ?? "Other URL";
      return { label: `${host} · ${rule}`, id: `url-${i}`, detail: `${uri} · ${rule}` };
    }));
  }

  // Non-login payloads are untyped. Other properties are available in the full item JSON.
  function fields(record: unknown, labels: Record<string, string>) {
    if (!record || typeof record !== "object") return;
    for (const [key, label] of Object.entries(labels)) {
      masked(label, (record as Record<string, unknown>)[key]);
    }
  }
  function otherDetails() {
    if (item.type === itemType.card) fields(item.card, {
      cardholderName: "Cardholder", brand: "Brand", number: "Card number",
      expMonth: "Expiry month", expYear: "Expiry year", code: "Security code",
    });
    if (item.type === itemType.identity) fields(item.identity, {
      title: "Title", firstName: "First name", middleName: "Middle name", lastName: "Last name",
      username: "Username", company: "Company", email: "Email", phone: "Phone",
      address1: "Address", address2: "Address 2", address3: "Address 3", city: "City",
      state: "State", postalCode: "Postal code", country: "Country", ssn: "SSN",
      passportNumber: "Passport number", licenseNumber: "License number",
    });
    if (item.type === itemType.sshKey) fields(item.sshKey, {
      keyFingerprint: "Fingerprint", publicKey: "Public key", privateKey: "Private key",
    });
  }

  const login = item.type === itemType.login ? item.login : null;
  if (login) loginDetails(login);
  else otherDetails();
  masked("Notes", item.notes);
  add("Custom fields", customFieldValues(item));
  item.passwordHistory?.forEach((entry, i) => {
    if (entry && typeof entry === "object" && "password" in entry) masked(`Previous password ${i + 1}`, entry.password);
  });
  if (item.reprompt === 1) add("Password reprompt", { label: "Required" });
  if (login?.httpAuthenticationEnabled) add("HTTP authentication", { label: "Enabled" });
  if (item.favorite) add("Favorite", { label: "Yes" });
  if (Array.isArray(item.attachments) && item.attachments.length) {
    add("Attachments", { label: String(item.attachments.length), id: "attachments", detail: item.attachments });
  }
  const extra = item.type === itemType.login && additionalData(item);
  if (extra) {
    const detail = Object.fromEntries(extra.fields);
    if (extra.login.length) detail.login = Object.fromEntries(extra.login);
    add("Additional data", { label: "Present", id: "extra", detail });
  }
  if (item.creationDate != null) add("Created", { label: formatItemDate(parseItemDate(item.creationDate)) });
  if (item.revisionDate != null) add("Last modified", { label: formatItemDate(parseItemDate(item.revisionDate)) });
  return rows;
}
