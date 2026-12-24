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

export type TotpChoice = {
  sourceIndex: number;
  removeSource: boolean;
};

export type JoinResult = {
  expectedVault: DecryptedVault;
  newVault: DecryptedVault;
  plan: JoinPlan;

  addedUrls: JoinUrl[];
  totp?: { source: JoinSource; canRemove: boolean };
  totpBackups: { source: JoinSource; fieldName?: string; tooLong: boolean }[];

  omittedUrls: JoinPlan["skipped"];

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
  choice?: TotpChoice,
  backupSources: ReadonlyMap<number, string> = new Map()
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

  const removed: JoinResult["removed"] = [];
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

  // Decide which source entries can be removed.
  let canRemoveTotpSource = false;
  for (const source of plan.sources) {
    const sourceItem = source.entry.item;

    const reasons = removalReasons(source, finalRecords);

    // Only the explicitly chosen source can be released from TOTP protection.
    // Compare the actual final value and keep every other removal check in force.
    if (source.totp) {
      if (source === totpSource && sourceItem.login?.totp === updatedMain.login?.totp) {
        canRemoveTotpSource = reasons.length === 0;
        if (!choice?.removeSource && canRemoveTotpSource) reasons.push("Kept as a TOTP backup");
      } else {
        reasons.push(source.totp === "conflict" ? "Different TOTP configuration" : "Contains TOTP");
      }
    }

    if (reasons.length > 0) {
      retained.push({
        source,
        reasons: [...new Set(reasons)],
      });

      continue;
    }

    removed.push(source);
  }

  // Remove approved sources using their original vault indexes.
  const removedIndexes = new Set(
    removed.map((source) => source.entry.index)
  );

  const hasChanges = updatedMain !== main || removed.length > 0;

  // Preserve the original reference when nothing changes.
  const newVault: DecryptedVault = hasChanges
    ? {
        ...vault,

        items: vault.items
          .map((item, index) => {
            return index === plan.main.index
              ? updatedMain
              : item;
          })
          .filter((_, index) => {
            return !removedIndexes.has(index);
          }),
      }
    : vault;

  return {
    expectedVault: vault,
    newVault,
    plan,
    addedUrls,
    totp: totpSource && { source: totpSource, canRemove: canRemoveTotpSource },
    totpBackups,
    omittedUrls,
    removed,
    retained,
  };
}
