import type {
  DecryptedVault,
  VaultItem,
} from "@/lib/openInBitwarden";

import { compatibleRecords, sameCustomField } from "./additionalData.ts";
import { workingCopy } from "./vaultState.ts";
import { getNormalizedDomain, getTotpStatus, parseHttpUrl, type DuplicateGroup } from "./findDuplicates.ts";

import {
  generateJoinPlan,
  backupPrefix,
  passkeyWarning,
  removalReasons,
  requiresReview,
  getUrls,
  getUrlKey,
  type JoinPlan,
  type JoinSelection,
  type JoinSource,
  type JoinUrl,
} from "./joinDuplicates.ts";

export type DuplicateAction = "archive" | "keep" | "remove";
export type FieldAction = "archive" | "copy" | "skip";

export type TotpChoice = {
  sourceIndex: number;
  approvedAction?: "archive" | "remove";
};

// A new field ID creates a backup. Null explicitly reuses an existing one.
type TotpBackups = ReadonlyMap<number, string | null>;

export type PasskeyChoice = { action: "active" } | { action: "backup"; id: string };

export type PasskeyOption = {
  id: string;
  source: JoinSource;
  label: string;
  action: PasskeyChoice["action"] | "unchanged";
  activeReason?: string;
  backupReason?: string;
  fieldName?: string;
};

export type JoinResult = {
  expectedVault: DecryptedVault;
  newVault: DecryptedVault;
  plan: JoinPlan;

  addedUrls: JoinUrl[];
  totp?: { source: JoinSource; canArchiveOrRemove: boolean };
  totpBackups: { source: JoinSource; existing: boolean; selected: boolean; fieldName?: string; tooLong: boolean }[];
  passkeys: PasskeyOption[];
  customFields: Map<JoinSource, { count: number; action: FieldAction; blocked?: string }>;
  archiveChoices: Map<JoinSource, { notes: boolean; fields: number }>;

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

function fieldName(field: CustomField) {
  return field.name?.trim().toLowerCase() ?? "";
}

const noteLimit = "Combined notes would be too long to import";

function appendNotes(notes: VaultItem["notes"], extra: VaultItem["notes"]) {
  // Match only whole notes, including those appended by an earlier join.
  if (!extra || (notes && `\n\n${notes}\n\n`.includes(`\n\n${extra}\n\n`))) return notes;
  const combined = notes ? notes + "\n\n" + extra : extra;
  // Allow room for encryption within Bitwarden's 10,000-character Notes limit.
  return new TextEncoder().encode(combined).length > 7200 ? false : combined;
}

// Stage the entire source before copying anything. One conflict keeps it active.
function planFields(item: VaultItem, fields: Map<string, CustomField | null>) {
  const additions = new Map<string, CustomField>();
  for (const field of item.fields ?? []) {
    const name = fieldName(field);
    const existing = additions.get(name) ?? fields.get(name);
    if (existing !== undefined) {
      if (!existing || !sameCustomField(existing, field)) return "Custom fields with the same name differ";
      continue;
    }
    if (!name) return "A custom field has no name";
    if (field.value && tooLongForField(field.value)) return "A custom field is too long to copy";
    additions.set(name, field);
  }
  return additions;
}

// Withdrawing a source can leave another approval needing an unapproved copy.
// Replay only previously checked logins, retaining independent approvals.
export function withdrawArchiveApproval(result: JoinResult, approvals: ReadonlySet<number>, withdrawn: number) {
  const main = result.plan.main.item;
  let notes = main.notes;
  const fields = new Set(main.fields?.map(fieldName));
  for (const key of [...result.totpBackups, ...result.passkeys]) {
    if (key.fieldName) fields.add(fieldName({ name: key.fieldName }));
  }
  for (const [source, choice] of result.customFields) {
    if (choice.action !== "copy" || choice.blocked) continue;
    for (const field of source.entry.item.fields ?? []) fields.add(fieldName(field));
  }

  const choices = new Map([...result.archiveChoices].map(([source, choice]) => [source.entry.index, choice]));
  const remaining = new Set<number>();
  for (const index of approvals) {
    const choice = choices.get(index);
    if (!choice || index === withdrawn) continue;
    const item = result.expectedVault.items[index];
    const next = appendNotes(notes, item.notes);
    if (next === false || (!choice.notes && next !== notes)) continue;
    const additions = new Set(item.fields?.map(fieldName).filter(name => !fields.has(name)));
    if (additions.size > choice.fields) continue;
    remaining.add(index);
    notes = next;
    for (const name of additions) fields.add(name);
  }
  return remaining;
}

function backupOptions(plan: JoinPlan, activeKey: string | null | undefined, selected: TotpBackups) {
  if (getTotpStatus(activeKey) !== "configured") return [];
  const hidden = plan.main.item.fields?.filter(field => field.type === hiddenFieldType) ?? [];
  const keys = new Set(hidden.map(field => field.value));
  const saved = new Set(hidden.filter(field => field.name?.startsWith(backupPrefix.totp)).map(field => field.value));
  const options: JoinResult["totpBackups"] = [];
  for (const source of plan.sources) {
    if (source.totp !== "conflict" && source.totp !== "copy") continue;
    const key = source.entry.item.login?.totp;
    if (!key || key === activeKey) continue;
    // Create one field per distinct key, but allow each source to reuse a saved key independently.
    const existing = saved.has(key);
    if (!existing && keys.has(key)) continue;
    keys.add(key);
    const id = selected.get(source.entry.index);
    const tooLong = !existing && tooLongForField(key);
    const fieldName = !existing && id && !tooLong ? backupPrefix.totp + id : undefined;
    options.push({ source, existing, selected: existing ? id === null : !!fieldName, fieldName, tooLong });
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

function activePasskeyBlock(main: VaultItem, source: VaultItem, key: Record<string, unknown>) {
  if (main.login?.fido2Credentials?.length) return "The kept login already has a passkey.";
  if (key.userName != null && key.userName !== main.login?.username) {
    return "The passkey belongs to a different username.";
  }
  if (typeof key.rpId !== "string" || !matchesPasskeySite(main, key.rpId) || !matchesPasskeySite(source, key.rpId)) {
    return "The passkey site must match both logins’ existing HTTPS websites.";
  }
  const required = ["keyType", "keyAlgorithm", "keyCurve", "counter", "discoverable", "creationDate"];
  if (required.some(name => typeof key[name] !== "string" || !key[name].trim())) return "Incomplete passkey data.";
}

function preparePasskeys(plan: JoinPlan, choices: ReadonlyMap<string, PasskeyChoice>) {
  const options: PasskeyOption[] = [];
  const fields: NonNullable<VaultItem["fields"]> = [];
  const existing = new Set(plan.main.item.fields?.filter(field => field.type === hiddenFieldType).map(field => field.value));
  const selected = [...choices].find(([, choice]) => choice.action === "active")?.[0];
  const covered = new Set<JoinSource>();
  let active: Record<string, unknown> | undefined;
  for (const source of plan.sources) {
    const credentials = source.entry.item.login?.fido2Credentials;
    if (!credentials?.length) continue;
    let allCopied = true;
    for (const [index, key] of credentials.entries()) {
      const id = `${source.entry.index}:${index}`;
      const label = source.entry.displayName + (credentials.length > 1 ? ` · Passkey ${index + 1}` : "");
      const choice = choices.get(id);
      const value = JSON.stringify(key);
      const missing = (name: string) => typeof key[name] !== "string" || !key[name].trim();
      const blocked = source.passkeys === "restricted" ? "Different account, access or password reprompt settings."
        : ["credentialId", "rpId", "keyValue"].some(missing) ? "Incomplete passkey data." : undefined;
      const backupReason = blocked ?? (tooLongForField(value) ? "This passkey is too large for a hidden field." : undefined);
      const activeReason = blocked ?? (selected && selected !== id ? "Clear the other active passkey first."
        : activePasskeyBlock(plan.main.item, source.entry.item, key));
      const option: PasskeyOption = { id, source, label, activeReason, backupReason, action: choice?.action ?? "unchanged" };
      if (!choice) allCopied = false;
      else if (choice.action === "active") {
        if (activeReason) throw new Error("This passkey cannot be used as the active passkey.");
        active = key;
      } else if (choice.action === "backup" && choice.id && !backupReason) {
        if (!existing.has(value)) {
          option.fieldName = backupPrefix.passkey + choice.id;
          fields.push({ name: option.fieldName, type: hiddenFieldType, value, linkedId: null });
        }
        existing.add(value);
      } else throw new Error("This passkey backup selection is no longer available.");
      options.push(option);
    }
    if (allCopied) covered.add(source);
  }
  if (options.filter(option => option.action !== "unchanged").length !== choices.size) {
    throw new Error("This passkey selection is no longer available.");
  }
  return { options, active, fields, covered };
}

// Prepare an automatic join without modifying the original vault.
export function prepareAutomaticJoin(
  vault: DecryptedVault,
  group: DuplicateGroup,
  mainIndex: number,
  selections: JoinSelection[],
  verifiedUrls: ReadonlySet<string> = new Set(),
  { action = "archive", totp: choice, backupSources = new Map(), passkeys = new Map(),
    fieldActions = new Map(), archiveApprovals = new Set() }: {
    action?: DuplicateAction;
    totp?: TotpChoice;
    backupSources?: TotpBackups;
    passkeys?: ReadonlyMap<string, PasskeyChoice>;
    fieldActions?: ReadonlyMap<number, FieldAction>;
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
  const omittedUrls = [...plan.skipped];

  const archived: JoinSource[] = [];
  const removed: JoinSource[] = [];
  const retained: JoinResult["retained"] = [];

  // Transfer approved URLs without losing their original properties.
  for (const url of plan.urlsToAdd) {
    if (requiresReview(url) && !verifiedUrls.has(getUrlKey(url))) {
      omittedUrls.push({
        url,
        reason: "URL requires verification",
      });

      continue;
    }

    const [mainRecord] = url.records;
    if (!url.records.every(record => compatibleRecords(mainRecord, record))) {
      omittedUrls.push({
        url,
        reason: "Conflicting additional URL properties",
      });

      continue;
    }

    finalUrls.push({ ...mainRecord });
    addedUrls.push(url);
  }

  // These sources require individual approval and never qualify for removal.
  const archiveChoices: JoinResult["archiveChoices"] = new Map();
  const customFields: JoinResult["customFields"] = new Map();
  // Build notes in approval order. A later approval can reuse an earlier paragraph.
  let notes = main.notes;
  const copiedNotes = new Set<number>();
  for (const index of archiveApprovals) {
    const next = appendNotes(notes, vault.items[index]?.notes);
    if (next === false) throw new Error("This archive approval is no longer valid.");
    if (next !== notes) copiedNotes.add(index);
    notes = next;
  }

  // A null entry marks a name with conflicting values, regardless of field order.
  const fields = new Map<string, CustomField | null>();
  for (const field of [...(main.fields ?? []), ...addedFields]) {
    const name = fieldName(field);
    const existing = fields.get(name);
    fields.set(name, existing === undefined || (existing && sameCustomField(existing, field)) ? field : null);
  }
  // An archive approval must never displace a field copy selected in Verify.
  const approved = (source: JoinSource) => archiveApprovals.has(source.entry.index);
  const order = new Map([...archiveApprovals].map((id, index) => [id, index]));
  const priority = (source: JoinSource) => fieldActions.get(source.entry.index) === "copy" ? -1
    : order.get(source.entry.index) ?? order.size;
  const sources = archiveApprovals.size || fieldActions.size
    ? [...plan.sources].sort((a, b) => priority(a) - priority(b))
    : plan.sources;
  let canArchiveOrRemove = false;
  for (const source of sources) {
    const sourceItem = source.entry.item;
    const index = source.entry.index;
    const reasons = removalReasons(source, finalUrls);
    const passkeysCovered = !source.passkeys || passkeyPlan.covered.has(source);
    const totpCovered = !source.totp || backupSources.has(index) ||
      (source === totpSource && sourceItem.login?.totp === activeKey);
    const blocker = reasons.find(reason => reason !== passkeyWarning && reason !== source.detailDifference);
    const fieldAction = fieldActions.get(index) ?? "archive";
    if (blocker || !passkeysCovered || !totpCovered) {
      if (source.differingFields) {
        const blocked = blocker === "Not all URL records have been preserved" ? "Verify this login’s URLs first."
          : blocker ?? "Copy this login’s keys first.";
        customFields.set(source, { count: source.differingFields, action: fieldAction, blocked });
      }
    } else if (source.detailDifference || source.passkeys || backupSources.has(index)) {
      if (fieldAction === "skip") {
        customFields.set(source, { count: source.differingFields, action: fieldAction });
        retained.push({ source, reasons: ["Custom fields left on the original login"] });
        continue;
      }
      const archive = action === "archive" && approved(source);
      const explicitCopy = fieldAction === "copy";
      const nextNotes = archive ? notes : appendNotes(notes, sourceItem.notes);
      // Another archive filling the notes must not cancel a valid field copy from Verify.
      const canCopyFields = nextNotes !== false || (explicitCopy && appendNotes(main.notes, sourceItem.notes) !== false);
      const additions = canCopyFields ? planFields(sourceItem, fields) : noteLimit;
      if (typeof additions === "string") {
        if (source.differingFields) customFields.set(source, { count: source.differingFields, action: fieldAction, blocked: additions });
        retained.push({ source, reasons: [additions] });
        continue;
      }
      const count = additions.size;
      if (count) customFields.set(source, { count, action: fieldAction });
      if (explicitCopy || archive) {
        for (const [name, field] of additions) {
          fields.set(name, field);
          addedFields.push(field);
        }
      }
      if (nextNotes === false) {
        retained.push({ source, reasons: [noteLimit] });
        continue;
      }
      archiveChoices.set(source, {
        notes: archive ? copiedNotes.has(index) : nextNotes !== notes,
        fields: explicitCopy ? 0 : count,
      });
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
    passkeys: passkeyPlan.options,
    customFields,
    archiveChoices,
    omittedUrls,
    action,
    archived,
    removed,
    retained,
  };
}
