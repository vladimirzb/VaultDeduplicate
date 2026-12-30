import type { VaultItem } from "@/lib/openInBitwarden";
import { recordIdentity } from "./additionalData.ts";
import { getNormalizedDomain, getTotpStatus, parseHttpUrl, uriMatch, type DuplicateEntry } from "./findDuplicates.ts";
import { backupKind, backupPrefix, getUrls, type JoinPlan, type JoinSource } from "./joinDuplicates.ts";

export type TotpChoice = {
  sourceIndex: number;
  approvedAction?: "archive" | "remove";
};

// A new field ID creates a backup. Null explicitly reuses an existing one.
export type TotpBackups = ReadonlyMap<number, string | null>;

export type PasskeyChoice = { action: "active" } | { action: "backup"; id: string };

export type PasskeyOption = {
  id: string;
  number: number;
  source: JoinSource;
  label: string;
  action: PasskeyChoice["action"] | "unchanged";
  activeReason?: string;
  backupReason?: string;
  fieldName?: string;
  reusedBackup?: "existing" | "shared";
};

export type TotpBackupOption = {
  source: JoinSource;
  existing: boolean;
  shared: boolean;
  selected: boolean;
  fieldName?: string;
  tooLong: boolean;
};

const hiddenFieldType = 1;

// Leave room for encryption and base64 within Bitwarden's 5,000-character limit.
const maxFieldBytes = 3_600;

export function tooLongForField(value: string) {
  return new TextEncoder().encode(value).length > maxFieldBytes;
}

type CustomField = NonNullable<VaultItem["fields"]>[number];

function hasPasskeyData(key: Record<string, unknown>) {
  return ["credentialId", "rpId", "keyValue"].every(name => typeof key[name] === "string" && key[name].trim());
}

function savedPasskey(value: string) {
  if (!value.startsWith("{") || tooLongForField(value)) return;
  try {
    const record = JSON.parse(value);
    // Reject ambiguous input such as duplicate properties or lossy numbers in arbitrary hidden fields.
    if (JSON.stringify(record) === value && hasPasskeyData(record)) return recordIdentity(record);
  } catch {
    // Other hidden fields can contain any text.
  }
}

export function backupIdentity({ name, type, value, linkedId, ...extra }: CustomField) {
  // Only generated backups have interchangeable names. Preserve any extra field data.
  if (!value || linkedId != null || Object.keys(extra).length) return;
  const kind = backupKind({ name, type });
  if (kind === "totp" && value.trim()) return "totp:" + value;
  if (kind === "passkey") {
    const identity = savedPasskey(value);
    if (identity) return "passkey:" + identity;
  }
}

// The first explicit selection owns the backup, even when it appears last in the list.
function backupOwners(plan: JoinPlan, selected: TotpBackups) {
  const pending = new Map<string, number>();
  const byIndex = new Map(plan.sources.map(({ entry }) => [entry.index, entry.item.login?.totp]));
  for (const [index, id] of selected) {
    const key = byIndex.get(index);
    if (id && key && !pending.has(key)) pending.set(key, index);
  }
  return pending;
}

function backupOptions(plan: JoinPlan, activeKey: string | null | undefined, selected: TotpBackups) {
  if (getTotpStatus(activeKey) !== "configured") return [];
  const hidden = plan.main.item.fields?.filter(field => field.type === hiddenFieldType) ?? [];
  const keys = new Set(hidden.map(field => field.value));
  const saved = new Set(hidden.filter(field => backupKind(field) === "totp").map(field => field.value));
  const pending = backupOwners(plan, selected);
  const options: TotpBackupOption[] = [];

  function addBackup(source: JoinSource, key: string) {
    const existing = saved.has(key);
    if (!existing && keys.has(key)) return;
    const id = selected.get(source.entry.index);
    const tooLong = !existing && tooLongForField(key);
    const shared = pending.has(key) && pending.get(key) !== source.entry.index;
    const fieldName = !existing && id && !tooLong && !shared ? backupPrefix.totp + id : undefined;
    options.push({ source, existing, shared, selected: existing ? id === null : !!id && !tooLong, fieldName, tooLong });
  }

  for (const source of plan.sources) {
    if (source.totp !== "conflict" && source.totp !== "copy") continue;
    const key = source.entry.item.login?.totp;
    if (!key || key === activeKey) continue;
    addBackup(source, key);
  }
  return options;
}

// A newly added URL must never be able to establish trust for its own passkey.
function matchesPasskeySite(item: VaultItem, rpId: string) {
  const rp = rpId.toLowerCase();
  return getUrls(item).some(({ uri, match }) => {
    if (match === uriMatch.regex || match === uriMatch.never) return false;
    if (!/^https:\/\//i.test(uri) || /[\s\\]/.test(uri)) return false;
    const site = parseHttpUrl(uri);
    const domain = site && getNormalizedDomain(site)?.domain;
    return site && domain && (rp === domain || rp.endsWith("." + domain)) &&
      (site.hostname === rp || site.hostname.endsWith("." + rp));
  });
}

function activePasskeyBlock(main: DuplicateEntry, source: DuplicateEntry, key: Record<string, unknown>) {
  if (main.item.login?.fido2Credentials?.length) return "The kept login already has a passkey.";
  if (key.userName != null && key.userName !== main.item.login?.username) {
    return "The passkey belongs to a different username.";
  }
  if (typeof key.rpId !== "string" || !matchesPasskeySite(main.original, key.rpId) || !matchesPasskeySite(source.original, key.rpId)) {
    return "The passkey site must match both logins’ original HTTPS websites.";
  }
  const required = ["keyType", "keyAlgorithm", "keyCurve", "counter", "discoverable", "creationDate"];
  if (required.some(name => typeof key[name] !== "string" || !key[name].trim())) return "Incomplete passkey data.";
}

function existingPasskeyBackups(plan: JoinPlan) {
  const saved = new Set<string>();
  if (!plan.sources.some(source => source.passkeys === "copy")) return saved;
  for (const field of plan.main.item.fields ?? []) {
    if (backupKind(field) !== "passkey" || !field.value) continue;
    const identity = savedPasskey(field.value);
    if (identity) saved.add(identity);
  }
  return saved;
}

type PendingPasskey = { option: PasskeyOption; value: string; name: string };

function passkeyFields(choices: ReadonlyMap<string, PasskeyChoice>, pending: Map<string, PendingPasskey>, options: PasskeyOption[]) {
  const fields: NonNullable<VaultItem["fields"]> = [];
  // Resolve all selections before describing reuse in any source's menu.
  const backedUp = new Set<number>();
  for (const id of choices.keys()) {
    const backup = pending.get(id);
    if (!backup || backedUp.has(backup.option.number)) continue;
    backedUp.add(backup.option.number);
    backup.option.fieldName = backup.name;
    fields.push({ name: backup.name, type: hiddenFieldType, value: backup.value, linkedId: null });
  }
  for (const option of options) {
    if (!option.backupReason && !option.fieldName && backedUp.has(option.number)) option.reusedBackup = "shared";
  }
  return fields;
}

function preparePasskeys(plan: JoinPlan, choices: ReadonlyMap<string, PasskeyChoice>) {
  // Share a display number only for complete records matching the backup comparison.
  const numbers = new Map<string, number>();
  let nextNumber = 1;
  function numberFor(value: string, complete: boolean) {
    if (!complete) return nextNumber++;
    if (!numbers.has(value)) numbers.set(value, nextNumber++);
    return numbers.get(value)!;
  }
  const keptNumbers = (plan.main.item.login?.fido2Credentials ?? []).map(key =>
    numberFor(recordIdentity(key), hasPasskeyData(key)));
  const options: PasskeyOption[] = [];
  const saved = existingPasskeyBackups(plan);
  const pending = new Map<string, PendingPasskey>();
  const selected = [...choices].find(([, choice]) => choice.action === "active")?.[0];
  const covered = new Set<JoinSource>();
  let active: Record<string, unknown> | undefined;

  function addOption(source: JoinSource, index: number, key: Record<string, unknown>, multiple: boolean) {
    const id = `${source.entry.index}:${index}`;
    const choice = choices.get(id);
    const value = JSON.stringify(key);
    const complete = hasPasskeyData(key);
    const identity = recordIdentity(key);
    const number = numberFor(identity, complete);
    const label = source.entry.displayName + (multiple ? ` · Passkey ${number}` : "");
    let blocked: string | undefined;
    if (source.passkeys === "restricted") blocked = "Different account, access or password reprompt settings.";
    else if (!complete) blocked = "Incomplete passkey data.";
    const backupReason = blocked ?? (tooLongForField(value) ? "This passkey is too large for a hidden field." : undefined);
    const activeReason = blocked ?? (selected && selected !== id ? "Clear the other active passkey first."
      : activePasskeyBlock(plan.main, source.entry, key));
    const option: PasskeyOption = { id, number, source, label, activeReason, backupReason, action: choice?.action ?? "unchanged" };
    if (!backupReason && saved.has(identity)) option.reusedBackup = "existing";
    options.push(option);
    if (choice) applyChoice(option, choice, key, value);
    return !!choice;
  }

  function applyChoice(option: PasskeyOption, choice: PasskeyChoice, key: Record<string, unknown>, value: string) {
    if (choice.action === "active") {
      if (option.activeReason) throw new Error("This passkey cannot be used as the active passkey.");
      active = key;
    } else if (choice.action === "backup" && choice.id && !option.backupReason) {
      if (!option.reusedBackup) pending.set(option.id, { option, value, name: backupPrefix.passkey + choice.id });
    } else throw new Error("This passkey backup selection is no longer available.");
  }

  for (const source of plan.sources) {
    const credentials = source.entry.item.login?.fido2Credentials;
    if (!credentials?.length) continue;
    let allCopied = true;
    for (const [index, key] of credentials.entries()) {
      if (!addOption(source, index, key, credentials.length > 1)) allCopied = false;
    }
    if (allCopied) covered.add(source);
  }
  if (options.filter(option => option.action !== "unchanged").length !== choices.size) {
    throw new Error("This passkey selection is no longer available.");
  }
  const fields = passkeyFields(choices, pending, options);
  return { options, active, fields, covered, keptNumbers };
}

export function prepareKeys(
  plan: JoinPlan,
  choice: TotpChoice | undefined,
  backupSources: TotpBackups,
  passkeys: ReadonlyMap<string, PasskeyChoice>
) {
  const main = plan.main.item;
  if (!main.login) {
    throw new Error("The main item has no login information");
  }

  const totpSource = plan.sources.find(source => source.entry.index === choice?.sourceIndex);
  if (choice && totpSource?.totp !== "copy" && totpSource?.totp !== "identical") {
    throw new Error("This login cannot supply TOTP for the main login.");
  }
  const copyTotp = totpSource?.totp === "copy";
  const activeKey = copyTotp ? totpSource.entry.item.login?.totp : main.login.totp;
  const totpBackups = backupOptions(plan, activeKey, backupSources);
  const passkeyPlan = preparePasskeys(plan, passkeys);
  const totpFields: NonNullable<VaultItem["fields"]> = totpBackups
    .filter(({ fieldName }) => fieldName)
    .map(({ source, fieldName }) => ({
      name: fieldName, type: hiddenFieldType, value: source.entry.item.login?.totp, linkedId: null,
    }));
  if (totpBackups.filter(option => option.selected).length !== backupSources.size) {
    throw new Error("This TOTP backup selection is no longer available.");
  }
  const backupFields = [...totpFields, ...passkeyPlan.fields];
  return { totpSource, copyTotp, activeKey, totpBackups, passkeyPlan, backupFields };
}
