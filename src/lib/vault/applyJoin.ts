import type {
  DecryptedVault,
  VaultItem,
} from "@/lib/openInBitwarden";

import { recordIdentity } from "./additionalData.ts";
import { workingCopy } from "./vaultState.ts";
import { getNormalizedDomain, getTotpStatus, parseHttpUrl, type DuplicateEntry, type DuplicateGroup } from "./findDuplicates.ts";

import {
  generateJoinPlan,
  backupKind,
  backupPrefix,
  passkeyWarning,
  removalReasons,
  urlOmission,
  getUrls,
  type JoinPlan,
  type JoinSelection,
  type JoinSource,
  type JoinUrl,
} from "./joinDuplicates.ts";

export type DuplicateAction = "archive" | "keep" | "remove";
export type FieldComparison = {
  status: "new" | "matches" | "shared" | "rename" | "skipped" | "unavailable";
  keptIndex?: number;
  copyName?: string;
};

export type TotpChoice = {
  sourceIndex: number;
  approvedAction?: "archive" | "remove";
};

// A new field ID creates a backup. Null explicitly reuses an existing one.
type TotpBackups = ReadonlyMap<number, string | null>;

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

export type JoinResult = {
  expectedVault: DecryptedVault;
  newVault: DecryptedVault;
  plan: JoinPlan;

  addedUrls: JoinUrl[];
  totp?: { source: JoinSource; canArchiveOrRemove: boolean };
  totpBackups: { source: JoinSource; existing: boolean; shared: boolean; selected: boolean; fieldName?: string; tooLong: boolean }[];
  keptPasskeyNumbers: number[];
  passkeys: PasskeyOption[];
  noteOrder: ReadonlyMap<number, number>;
  customFields: Map<JoinSource, { count: number; skipped: number; blocked?: string; comparisons: FieldComparison[] }>;
  archiveChoices: Map<JoinSource, { notes: boolean }>;

  omittedUrls: JoinPlan["skipped"];

  action: DuplicateAction;
  archived: JoinSource[];
  removed: JoinSource[];

  retained: {
    source: JoinSource;
    reasons: string[];
  }[];
};

const hiddenFieldType = 1;

// Leave room for encryption and base64 within Bitwarden's 5,000-character limit.
function tooLongForField(value: string) {
  return new TextEncoder().encode(value).length > 3600;
}

type CustomField = NonNullable<VaultItem["fields"]>[number];

function fieldKey(field: CustomField) {
  const name = field.name?.trim().toLowerCase();
  // Distinct unnamed records can coexist. Only reuse an exact copy.
  return name ? "name:" + name : "unnamed:" + recordIdentity(field);
}

const noteLimit = "Combined notes would be too long to import";

function appendNotes(notes: VaultItem["notes"], extra: VaultItem["notes"]) {
  // Match only whole notes, including those appended by an earlier join.
  if (!extra || (notes && `\n\n${notes}\n\n`.includes(`\n\n${extra}\n\n`))) return notes;
  const combined = notes ? notes + "\n\n" + extra : extra;
  // Allow room for encryption within Bitwarden's 10,000-character Notes limit.
  return new TextEncoder().encode(combined).length > 7200 ? false : combined;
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

function backupIdentity({ name, type, value, linkedId, ...extra }: CustomField) {
  // Only generated backups have interchangeable names. Preserve any extra field data.
  if (!value || linkedId != null || Object.keys(extra).length) return;
  const kind = backupKind({ name, type });
  if (kind === "totp" && value.trim()) return "totp:" + value;
  if (kind === "passkey") {
    const identity = savedPasskey(value);
    if (identity) return "passkey:" + identity;
  }
}

function indexFields() {
  const names = new Map<string, number>();
  const records = new Map<string, number>();
  const numbered = new Map<string, { number: number; index: number }[]>();
  const next = new Map<string, number>();

  // Nonnegative indexes refer to the kept login. Pending copies have no owner there yet.
  function add(field: CustomField, index = -1) {
    const key = fieldKey(field);
    if (!names.has(key)) names.set(key, index);
    const identity = backupIdentity(field) ?? recordIdentity(field);
    if (!records.has(identity)) records.set(identity, index);

    const suffix = field.name?.match(/ \(([1-9]\d*)\)$/);
    if (!field.name || !suffix || Number(suffix[1]) < 2) return;
    const original = recordIdentity({ ...field, name: field.name.slice(0, suffix.index) });
    const copies = numbered.get(original) ?? [];
    copies.push({ number: Number(suffix[1]), index });
    numbered.set(original, copies);
  }

  return { names, records, numbered, next, add };
}

export function getFieldKey(entryIndex: number, fieldIndex: number) {
  return `${entryIndex}:${fieldIndex}`;
}

export function skippedFieldsLabel(count: number) {
  return `${count} custom field${count === 1 ? "" : "s"} skipped`;
}

// Stage the selected fields before copying anything. A blocked field cancels the batch.
function planFields(entry: DuplicateEntry, fields: ReturnType<typeof indexFields>, excluded: ReadonlySet<string>) {
  const incoming = entry.item.fields ?? [];
  const additions: CustomField[] = [];
  const staged = indexFields();
  const sourceKeys = new Set(incoming.map(fieldKey));
  let blocked: string | undefined;
  const comparisons = incoming.map<FieldComparison>((field, index) => {
    const skip = excluded.has(getFieldKey(entry.index, index));
    const key = fieldKey(field);
    const backup = backupIdentity(field);
    const identity = backup ?? recordIdentity(field);
    let match = fields.records.get(identity) ?? staged.records.get(identity);
    let copy = field;
    const name = field.name?.trim();
    if (match === undefined && name && (fields.names.has(key) || staged.names.has(key))) {
      // Cache occupied slots across sources, but reserve sibling names only for this batch.
      let number = staged.next.get(key);
      if (number === undefined) {
        number = fields.next.get(key) ?? 2;
        while (fields.names.has(`${key} (${number})`)) number++;
        fields.next.set(key, number);
      }
      const occupied = (candidate: string) => fields.names.has(candidate) || staged.names.has(candidate) || sourceKeys.has(candidate);
      while (occupied(`${key} (${number})`)) number++;
      staged.next.set(key, number);
      const original = recordIdentity({ ...field, name });
      const copies = [...(fields.numbered.get(original) ?? []), ...(staged.numbered.get(original) ?? [])];
      const prior = copies.filter(c => c.number < number && !sourceKeys.has(`${key} (${c.number})`))
        .sort((a, b) => a.number - b.number)[0];
      match = prior?.index;
      copy = { ...field, name: `${name} (${number})` };
    }
    if (match !== undefined) {
      if (skip && copy !== field) return { status: "skipped" };
      if (match < 0) return { status: skip ? "skipped" : "shared" };
      return backup || copy !== field ? { status: "matches", keptIndex: match } : { status: "matches" };
    }
    if ((copy.name && tooLongForField(copy.name)) || (field.value && tooLongForField(field.value))) {
      blocked = "A custom field is too long to copy";
      return { status: "unavailable" };
    }
    if (!skip) {
      additions.push(copy);
      staged.add(copy);
    }
    if (copy === field || !copy.name) return { status: skip ? "skipped" : "new" };
    const keptIndex = fields.names.get(key) ?? -1;
    const comparison: FieldComparison = skip ? { status: "skipped" } : { status: "rename", copyName: copy.name };
    if (keptIndex >= 0) comparison.keptIndex = keptIndex;
    return comparison;
  });
  return { additions, comparisons, blocked };
}

// Withdrawing a source can leave another approval needing an unapproved note.
export function withdrawArchiveApproval(result: JoinResult, approvals: ReadonlySet<number>, withdrawn: number) {
  let notes = result.plan.main.item.notes;
  const choices = new Map([...result.archiveChoices].map(([source, choice]) => [source.entry.index, choice]));
  const remaining = new Set<number>();
  for (const index of approvals) {
    const choice = choices.get(index);
    if (!choice || index === withdrawn) continue;
    const item = result.expectedVault.items[index];
    const next = appendNotes(notes, item.notes);
    if (next === false || (!choice.notes && next !== notes)) continue;
    remaining.add(index);
    notes = next;
  }
  return remaining;
}

function backupOptions(plan: JoinPlan, activeKey: string | null | undefined, selected: TotpBackups) {
  if (getTotpStatus(activeKey) !== "configured") return [];
  const hidden = plan.main.item.fields?.filter(field => field.type === hiddenFieldType) ?? [];
  const keys = new Set(hidden.map(field => field.value));
  const saved = new Set(hidden.filter(field => backupKind(field) === "totp").map(field => field.value));
  // The first explicit selection owns the backup, even when it appears last in the list.
  const pending = new Map<string, number>();
  const byIndex = new Map(plan.sources.map(({ entry }) => [entry.index, entry.item.login?.totp]));
  for (const [index, id] of selected) {
    const key = byIndex.get(index);
    if (id && key && !pending.has(key)) pending.set(key, index);
  }
  const options: JoinResult["totpBackups"] = [];
  for (const source of plan.sources) {
    if (source.totp !== "conflict" && source.totp !== "copy") continue;
    const key = source.entry.item.login?.totp;
    if (!key || key === activeKey) continue;
    const existing = saved.has(key);
    if (!existing && keys.has(key)) continue;
    const id = selected.get(source.entry.index);
    const tooLong = !existing && tooLongForField(key);
    const shared = pending.has(key) && pending.get(key) !== source.entry.index;
    const fieldName = !existing && id && !tooLong && !shared ? backupPrefix.totp + id : undefined;
    options.push({ source, existing, shared, selected: existing ? id === null : !!id && !tooLong, fieldName, tooLong });
  }
  return options;
}

// A newly added URL must never be able to establish trust for its own passkey.
function matchesPasskeySite(item: VaultItem, rpId: string) {
  const rp = rpId.toLowerCase();
  return getUrls(item).some(({ uri, match }) => {
    if (match === 4 || match === 5 || !/^https:\/\//i.test(uri) || /[\s\\]/.test(uri)) return false;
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

function hasPasskeyData(key: Record<string, unknown>) {
  return ["credentialId", "rpId", "keyValue"].every(name => typeof key[name] === "string" && key[name].trim());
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
  const fields: NonNullable<VaultItem["fields"]> = [];
  const saved = new Set<string>();
  const pending = new Map<string, { option: PasskeyOption; value: string; name: string }>();
  for (const field of plan.sources.some(source => source.passkeys === "copy") ? plan.main.item.fields ?? [] : []) {
    if (backupKind(field) !== "passkey" || !field.value) continue;
    const identity = savedPasskey(field.value);
    if (identity) saved.add(identity);
  }
  const selected = [...choices].find(([, choice]) => choice.action === "active")?.[0];
  const covered = new Set<JoinSource>();
  let active: Record<string, unknown> | undefined;
  for (const source of plan.sources) {
    const credentials = source.entry.item.login?.fido2Credentials;
    if (!credentials?.length) continue;
    let allCopied = true;
    for (const [index, key] of credentials.entries()) {
      const id = `${source.entry.index}:${index}`;
      const choice = choices.get(id);
      const value = JSON.stringify(key);
      const complete = hasPasskeyData(key);
      const identity = recordIdentity(key);
      const number = numberFor(identity, complete);
      const label = source.entry.displayName + (credentials.length > 1 ? ` · Passkey ${number}` : "");
      const blocked = source.passkeys === "restricted" ? "Different account, access or password reprompt settings."
        : !complete ? "Incomplete passkey data." : undefined;
      const backupReason = blocked ?? (tooLongForField(value) ? "This passkey is too large for a hidden field." : undefined);
      const activeReason = blocked ?? (selected && selected !== id ? "Clear the other active passkey first."
        : activePasskeyBlock(plan.main, source.entry, key));
      const option: PasskeyOption = { id, number, source, label, activeReason, backupReason, action: choice?.action ?? "unchanged" };
      if (!backupReason && saved.has(identity)) option.reusedBackup = "existing";
      if (!choice) allCopied = false;
      else if (choice.action === "active") {
        if (activeReason) throw new Error("This passkey cannot be used as the active passkey.");
        active = key;
      } else if (choice.action === "backup" && choice.id && !backupReason) {
        if (!option.reusedBackup) pending.set(id, { option, value, name: backupPrefix.passkey + choice.id });
      } else throw new Error("This passkey backup selection is no longer available.");
      options.push(option);
    }
    if (allCopied) covered.add(source);
  }
  if (options.filter(option => option.action !== "unchanged").length !== choices.size) {
    throw new Error("This passkey selection is no longer available.");
  }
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
  return { options, active, fields, covered, keptNumbers };
}

// Prepare an automatic join without modifying the original vault.
export function prepareAutomaticJoin(
  vault: DecryptedVault,
  group: DuplicateGroup,
  mainIndex: number,
  selections: JoinSelection[],
  verifiedUrls: ReadonlySet<string> = new Set(),
  { action = "archive", excludedUrls, totp: choice, backupSources = new Map(), passkeys = new Map(),
    excludedFields = new Set(), archiveApprovals = new Set() }: {
    action?: DuplicateAction;
    excludedUrls?: ReadonlySet<string>;
    totp?: TotpChoice;
    backupSources?: TotpBackups;
    passkeys?: ReadonlyMap<string, PasskeyChoice>;
    excludedFields?: ReadonlySet<string>;
    archiveApprovals?: ReadonlySet<number>;
  } = {}
): JoinResult {
  if (group.entries.some(entry => vault.items[entry.index] !== entry.item)) {
    throw new Error("The vault has changed. Review the duplicate group again.");
  }

  const plan = generateJoinPlan(group, mainIndex, selections, "automatic");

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
  const addedFields = [...totpFields, ...passkeyPlan.fields];

  // Start with every original URL in the main item.
  const finalUrls = [...(main.login.uris ?? [])];

  const addedUrls: JoinResult["addedUrls"] = [];
  let sharedCount = 0;
  const omittedUrls = [...plan.skipped];

  const archived: JoinSource[] = [];
  const removed: JoinSource[] = [];
  const retained: JoinResult["retained"] = [];

  // Transfer approved URLs without losing their original properties.
  for (const url of plan.urlsToAdd) {
    const reason = urlOmission(url, verifiedUrls, excludedUrls);
    if (reason) {
      omittedUrls.push({ url, reason });
      continue;
    }

    finalUrls.push({ ...url.records[0] });
    addedUrls.push(url.sources.size > 1 ? { ...url, sharedNumber: ++sharedCount } : url);
  }

  // These sources require individual approval and never qualify for removal.
  const archiveChoices: JoinResult["archiveChoices"] = new Map();
  const customFields: JoinResult["customFields"] = new Map();
  // Build notes in approval order. A later approval can reuse an earlier paragraph.
  let notes = main.notes;
  const noteOrder = new Map<number, number>();
  for (const index of archiveApprovals) {
    const next = appendNotes(notes, vault.items[index]?.notes);
    if (next === false) throw new Error("This archive approval is no longer valid.");
    if (next !== notes) noteOrder.set(index, noteOrder.size + 1);
    notes = next;
  }

  const fields = indexFields();
  main.fields?.forEach(fields.add);
  for (const field of addedFields) fields.add(field);
  const approved = (source: JoinSource) => archiveApprovals.has(source.entry.index);
  let canArchiveOrRemove = false;
  for (const source of plan.sources) {
    const sourceItem = source.entry.item;
    const index = source.entry.index;
    const reasons = removalReasons(source, finalUrls);
    const passkeysCovered = !source.passkeys || passkeyPlan.covered.has(source);
    const totpCovered = !source.totp || backupSources.has(index) ||
      (source === totpSource && sourceItem.login?.totp === activeKey);
    const blocker = reasons.find(reason => reason !== passkeyWarning && reason !== source.detailDifference);
    const unavailable = () => (sourceItem.fields ?? []).map<FieldComparison>(() => ({ status: "unavailable" }));
    if (blocker || !passkeysCovered || !totpCovered) {
      if (source.differingFields) {
        const blocked = blocker === "Not all URL records have been preserved" ? "Verify this login’s URLs first."
          : blocker ?? (!totpCovered && sourceItem.login?.totp === activeKey && source.totp !== "restricted"
            ? "Choose this login as the active TOTP source to copy its fields." : "Copy this login’s keys first.");
        customFields.set(source, { count: 0, skipped: 0, blocked, comparisons: unavailable() });
      }
    } else if (source.detailDifference || source.passkeys || backupSources.has(index)) {
      const { additions, comparisons, blocked } = planFields(source.entry, fields, excludedFields);
      const archive = action === "archive" && approved(source);
      const nextNotes = archive ? notes : appendNotes(notes, sourceItem.notes);
      // Archive approvals can change note capacity, never the field choices shown in Verify.
      const canCopyFields = !source.differingFields || appendNotes(main.notes, sourceItem.notes) !== false;
      const reason = canCopyFields ? blocked : noteLimit;
      if (reason) {
        if (source.differingFields) customFields.set(source, {
          count: 0, skipped: 0, blocked: reason, comparisons: canCopyFields ? comparisons : unavailable(),
        });
        retained.push({ source, reasons: [reason] });
        continue;
      }
      const skipped = comparisons.filter(field => field.status === "skipped").length;
      if (source.differingFields) customFields.set(source, { count: additions.length, skipped, comparisons });
      for (const field of additions) {
        fields.add(field);
        addedFields.push(field);
      }
      if (skipped || nextNotes === false) {
        const warnings = skipped ? [skippedFieldsLabel(skipped)] : [];
        if (nextNotes === false) warnings.push(noteLimit);
        retained.push({ source, reasons: warnings });
        continue;
      }
      archiveChoices.set(source, { notes: archive ? noteOrder.has(index) : nextNotes !== notes });
      if (archive) {
        archived.push(source);
        continue;
      }
    }

    if (source.totp) {
      if (source === totpSource && sourceItem.login?.totp === activeKey) {
        canArchiveOrRemove = reasons.length === 0;
        if (canArchiveOrRemove && choice?.approvedAction !== action) reasons.push("Kept as a TOTP backup");
      } else {
        reasons.push(source.totp === "conflict" ? "Different TOTP configuration" : "Contains TOTP");
      }
    }

    if (!reasons.length && action === "archive") archived.push(source);
    else if (!reasons.length && action === "remove") removed.push(source);
    else retained.push({ source, reasons: [...new Set(reasons)] });
  }
  if (archiveApprovals.size && (action !== "archive" ||
      [...archiveChoices.keys()].filter(approved).length !== archiveApprovals.size)) {
    throw new Error("This archive approval is no longer valid.");
  }

  // Copy the original configuration verbatim, including any otpauth URI parameters.
  const updatedMain: VaultItem =
    addedUrls.length > 0 || copyTotp || passkeyPlan.active || addedFields.length > 0 || notes !== main.notes
      ? {
          ...main,
          ...(notes !== main.notes && { notes }),
          ...(addedFields.length > 0 && { fields: [...(main.fields ?? []), ...addedFields] }),
          login: {
            ...main.login,
            ...(addedUrls.length > 0 && { uris: finalUrls }),
            ...(copyTotp && { totp: activeKey }),
            ...(passkeyPlan.active && { fido2Credentials: [passkeyPlan.active] }),
          },
        }
      : main;

  let newVault = vault;
  if (updatedMain !== main || archived.length || removed.length) {
    const items = vault.items.slice();
    items[plan.main.index] = updatedMain;
    if (archived.length) {
      const archivedDate = new Date().toISOString();
      for (const { entry } of archived) items[entry.index] = { ...entry.item, archivedDate };
    }
    newVault = workingCopy(vault, items, new Set(removed.map(({ entry }) => entry.index)));
  }

  return {
    expectedVault: vault,
    newVault,
    plan,
    addedUrls,
    totp: totpSource && { source: totpSource, canArchiveOrRemove },
    totpBackups,
    keptPasskeyNumbers: passkeyPlan.keptNumbers,
    passkeys: passkeyPlan.options,
    noteOrder,
    customFields,
    archiveChoices,
    omittedUrls,
    action,
    archived,
    removed,
    retained,
  };
}
