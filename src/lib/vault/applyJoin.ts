import type {
  DecryptedVault,
  VaultItem,
  VaultUri,
} from "@/lib/openInBitwarden";

import { compatibleRecords } from "./additionalData";
import type { DuplicateGroup } from "./findDuplicates";

import {
  generateJoinPlan,
  removalReasons,
  getUrls,
  getUrlKey,
  type JoinPlan,
  type JoinSelection,
  type JoinSource,
  type JoinUrl,
} from "./joinDuplicates";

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

  omittedUrls: {
    url: JoinUrl;
    reason: string;
  }[];

  removed: JoinSource[];

  retained: {
    source: JoinSource;
    reasons: string[];
  }[];
};

// Ensure that duplicate entries still belong to the current vault.
function validateGroup(
  vault: DecryptedVault,
  group: DuplicateGroup
) {
  const validGroup = group.entries.every((entry) => {
    return (
      vault.items[entry.index] === entry.item &&
      entry.item.type === 1 &&
      !entry.item.deletedDate
    );
  });

  if (!validGroup) {
    throw new Error(
      "The vault has changed. Review the duplicate group again."
    );
  }
}

// Prepare an automatic join without modifying the original vault.
export function prepareAutomaticJoin(
  vault: DecryptedVault,
  group: DuplicateGroup,
  mainIndex: number,
  selections: JoinSelection[],
  verifiedUrls: ReadonlySet<string> = new Set(),
  choice?: TotpChoice
): JoinResult {
  validateGroup(vault, group);

  const plan = generateJoinPlan(
    group,
    mainIndex,
    selections
  );

  const main = plan.main.item;

  if (!main.login) {
    throw new Error("The main item has no login information");
  }

  const totpSource = plan.sources.find(source => source.entry.index === choice?.sourceIndex);
  if (choice && totpSource?.totp !== "copy" && totpSource?.totp !== "identical") {
    throw new Error("This login cannot supply TOTP for the main login.");
  }
  const copyTotp = totpSource?.totp === "copy";

  const mainUris = main.login.uris;

  if (
    mainUris != null &&
    !Array.isArray(mainUris)
  ) {
    throw new Error("The main item contains invalid URL records");
  }

  // Start with every original URL in the main item.
  const finalUrls = [...(mainUris ?? [])];

  const addedUrls: JoinResult["addedUrls"] = [];
  const omittedUrls: JoinResult["omittedUrls"] = [];

  const removed: JoinResult["removed"] = [];
  const retained: JoinResult["retained"] = [];

  // Collect the complete records of explicitly selected URLs.
  const selectedRecords = new Map<
    string,
    VaultUri[]
  >();

  for (const selection of selections) {
    const source = plan.sources.find((source) => {
      return source.entry.index === selection.entryIndex;
    });

    if (!source) {
      continue;
    }

    const indexes = new Set(selection.uriIndexes);

    for (const url of getUrls(source.entry.item)) {
      if (!indexes.has(url.index)) {
        continue;
      }

      const key = getUrlKey(url);
      const records = selectedRecords.get(key) ?? [];
      records.push(url.record);
      selectedRecords.set(key, records);
    }
  }

  // Transfer approved URLs without losing their original properties.
  for (const url of plan.urlsToAdd) {
    const key = getUrlKey(url);

    if (
      url.requiresReview &&
      !verifiedUrls.has(key)
    ) {
      omittedUrls.push({
        url,
        reason: "URL requires verification",
      });

      continue;
    }

    const records =
      selectedRecords.get(key) ?? [];

    const mainRecord = records[0];

    if (!mainRecord) {
      omittedUrls.push({
        url,
        reason: "Original URL record could not be found",
      });

      continue;
    }

    const validRecords = records.every((record) => {
      return compatibleRecords(
        mainRecord,
        record
      );
    });

    if (!validRecords) {
      omittedUrls.push({
        url,
        reason: "Conflicting additional URL properties",
      });

      continue;
    }

    // Protect against existing unsupported or conflicting records.
    const urlAlreadyPresent = finalUrls.some((record) => {
      return record?.uri === url.uri;
    });

    if (urlAlreadyPresent) {
      omittedUrls.push({
        url,
        reason: "An existing URL record requires review",
      });

      continue;
    }

    // Preserve the complete original URL object.
    finalUrls.push({
      ...mainRecord,
    });

    addedUrls.push(url);
  }

  // Copy the original configuration verbatim, including any otpauth URI parameters.
  const updatedMain: VaultItem =
    addedUrls.length > 0 || copyTotp
      ? {
          ...main,
          login: {
            ...main.login,
            ...(addedUrls.length > 0 && { uris: finalUrls }),
            ...(copyTotp && { totp: totpSource.entry.item.login?.totp }),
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
    omittedUrls,
    removed,
    retained,
  };
}
