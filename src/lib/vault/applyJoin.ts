import type {
  DecryptedVault,
  VaultItem,
} from "@/lib/openInBitwarden";

import { compatibleRecords, sameCustomField } from "./additionalData.ts";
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

export type TotpChoice = {
  sourceIndex: number;
  approvedAction?: "archive" | "remove";
};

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
  totpBackups: { source: JoinSource; fieldName?: string; tooLong: boolean }[];
  passkeys: PasskeyOption[];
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

// Stage the entire source before copying anything. One conflict keeps it active.
function planDetails(item: VaultItem, notes: VaultItem["notes"], fields: Map<string, CustomField>) {
  // Match only whole notes, including those appended by an earlier join.
  if (item.notes && (!notes || !`\n\n${notes}\n\n`.includes(`\n\n${item.notes}\n\n`))) {
    notes = notes ? notes + "\n\n" + item.notes : item.notes;
    // Allow room for encryption within Bitwarden's 10,000-character Notes limit.
    if (new TextEncoder().encode(notes).length > 7200) return "Combined notes would be too long to import";
  }
  const additions = new Map<string, CustomField>();
  for (const field of item.fields ?? []) {
    const name = fieldName(field);
    const existing = fields.get(name) ?? additions.get(name);
    if (existing) {
      if (!sameCustomField(existing, field)) return "Custom fields with the same name differ";
      continue;
    }
    if (!name) return "A custom field has no name";
    if (field.value && tooLongForField(field.value)) return "A custom field is too long to copy";
    additions.set(name, field);
  }
  return { notes, additions };
}

// Only offer distinct keys from eligible sources once the active TOTP slot is filled.
function backupOptions(plan: JoinPlan, activeKey: string | null | undefined, selected: ReadonlyMap<number, string>) {
  if (getTotpStatus(activeKey) !== "configured") return [];
  const fields = plan.main.item.fields ?? [];
  const keys = new Set(fields.filter(field => field.type === hiddenFieldType).map(field => field.value));
  keys.add(activeKey);
  const options: JoinResult["totpBackups"] = [];
  for (const source of plan.sources) {
    if (source.totp !== "conflict" && source.totp !== "copy") continue;
    const key = source.entry.item.login?.totp;
    if (!key || keys.has(key)) continue;
    keys.add(key);
    const id = selected.get(source.entry.index);
    const tooLong = tooLongForField(key);
    options.push({ source, fieldName: id ? backupPrefix.totp + id : undefined, tooLong });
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
  { action = "archive", totp: choice, backupSources = new Map(), passkeys = new Map(), archiveApprovals = new Set() }: {
    action?: DuplicateAction;
    totp?: TotpChoice;
    backupSources?: ReadonlyMap<number, string>;
    passkeys?: ReadonlyMap<string, PasskeyChoice>;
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
    .filter(({ fieldName, tooLong }) => fieldName && !tooLong)
    .map(({ source, fieldName }) => ({
      name: fieldName, type: hiddenFieldType, value: source.entry.item.login?.totp, linkedId: null,
    }));
  if (totpFields.length !== backupSources.size) {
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
  let notes = main.notes;
  const fields = new Map([...(main.fields ?? []), ...addedFields].map(field => [fieldName(field), field]));
  // Check selected copies first so a conflicting, unchecked login cannot displace them.
  const approved = (source: JoinSource) => archiveApprovals.has(source.entry.index);
  const sources = archiveApprovals.size
    ? [...plan.sources.filter(approved), ...plan.sources.filter(source => !approved(source))]
    : plan.sources;
  let canArchiveOrRemove = false;
  for (const source of sources) {
    const sourceItem = source.entry.item;
    const index = source.entry.index;
    const reasons = removalReasons(source, finalUrls);
    const passkeysCovered = !source.passkeys || passkeyPlan.covered.has(source);
    const totpCovered = !source.totp || backupSources.has(index) ||
      (source === totpSource && sourceItem.login?.totp === activeKey);
    if ((source.detailDifference || source.passkeys || backupSources.has(index)) && passkeysCovered && totpCovered &&
        reasons.every(reason => reason === passkeyWarning || reason === source.detailDifference)) {
      const details = planDetails(sourceItem, notes, fields);
      if (typeof details === "string") {
        retained.push({ source, reasons: [details] });
        continue;
      }
      archiveChoices.set(source, { notes: notes !== details.notes, fields: details.additions.size });
      if (action === "archive" && approved(source)) {
        notes = details.notes;
        for (const [name, field] of details.additions) {
          fields.set(name, field);
          addedFields.push(field);
        }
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
    let items = vault.items.slice();
    items[plan.main.index] = updatedMain;
    if (archived.length) {
      const archivedDate = new Date().toISOString();
      for (const { entry } of archived) items[entry.index] = { ...entry.item, archivedDate };
    }
    if (removed.length) {
      const indexes = new Set(removed.map(({ entry }) => entry.index));
      items = items.filter((_, index) => !indexes.has(index));
    }
    newVault = { ...vault, items };
  }

  return {
    expectedVault: vault,
    newVault,
    plan,
    addedUrls,
    totp: totpSource && { source: totpSource, canArchiveOrRemove },
    totpBackups,
    passkeys: passkeyPlan.options,
    archiveChoices,
    omittedUrls,
    action,
    archived,
    removed,
    retained,
  };
}
