import type {
  DecryptedVault,
  VaultItem,
} from "@/lib/openInBitwarden";

import { compatibleRecords } from "./additionalData.ts";
import { getTotpStatus, type DuplicateGroup } from "./findDuplicates.ts";

import {
  generateJoinPlan,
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

export type JoinResult = {
  expectedVault: DecryptedVault;
  newVault: DecryptedVault;
  plan: JoinPlan;

  addedUrls: JoinUrl[];
  totp?: { source: JoinSource; canArchiveOrRemove: boolean };
  totpBackups: { source: JoinSource; fieldName?: string; tooLong: boolean }[];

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
    // Leave room for encryption and base64 within Bitwarden's 5,000-character limit.
    const tooLong = new TextEncoder().encode(key).length > 3600;
    options.push({ source, fieldName: id ? `TOTP backup · ${id}` : undefined, tooLong });
  }
  return options;
}

// Prepare an automatic join without modifying the original vault.
export function prepareAutomaticJoin(
  vault: DecryptedVault,
  group: DuplicateGroup,
  mainIndex: number,
  selections: JoinSelection[],
  verifiedUrls: ReadonlySet<string> = new Set(),
  { action = "archive", totp: choice, backupSources = new Map() }: {
    action?: DuplicateAction;
    totp?: TotpChoice;
    backupSources?: ReadonlyMap<number, string>;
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
  const backups = totpBackups
    .filter(({ fieldName, tooLong }) => fieldName && !tooLong)
    .map(({ source, fieldName }) => ({
      name: fieldName, type: hiddenFieldType, value: source.entry.item.login?.totp, linkedId: null,
    }));
  if (backups.length !== backupSources.size) {
    throw new Error("This TOTP backup selection is no longer available.");
  }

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

  // Copy the original configuration verbatim, including any otpauth URI parameters.
  const updatedMain: VaultItem =
    addedUrls.length > 0 || copyTotp || backups.length > 0
      ? {
          ...main,
          ...(backups.length > 0 && { fields: [...(main.fields ?? []), ...backups] }),
          login: {
            ...main.login,
            ...(addedUrls.length > 0 && { uris: finalUrls }),
            ...(copyTotp && { totp: activeKey }),
          },
        }
      : main;

  const finalRecords = getUrls(updatedMain).map(url => url.record);

  // Archiving and removal require the same checks, including action-specific TOTP approval.
  let canArchiveOrRemove = false;
  for (const source of plan.sources) {
    const sourceItem = source.entry.item;

    const reasons = removalReasons(source, finalRecords);

    if (source.totp) {
      if (source === totpSource && sourceItem.login?.totp === updatedMain.login?.totp) {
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
    omittedUrls,
    action,
    archived,
    removed,
    retained,
  };
}
