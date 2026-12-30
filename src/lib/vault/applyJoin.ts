import type { DecryptedVault, VaultItem, VaultUri } from "@/lib/openInBitwarden";
import type { DuplicateGroup } from "./findDuplicates.ts";
import { workingCopy } from "./vaultState.ts";
import {
  generateJoinPlan, passkeyWarning, removalReasons, urlOmission,
  type JoinPlan, type JoinSelection, type JoinSource, type JoinUrl,
} from "./joinDuplicates.ts";
import { indexFields, planFields, skippedFieldsLabel, type FieldComparison } from "./joinFields.ts";
import {
  prepareKeys, type PasskeyChoice, type PasskeyOption, type TotpBackupOption, type TotpBackups, type TotpChoice,
} from "./joinKeys.ts";

export { getFieldKey, skippedFieldsLabel, type FieldComparison } from "./joinFields.ts";
export type { PasskeyChoice, PasskeyOption, TotpChoice } from "./joinKeys.ts";

export type DuplicateAction = "archive" | "keep" | "remove";

export type JoinResult = {
  expectedVault: DecryptedVault;
  newVault: DecryptedVault;
  plan: JoinPlan;

  addedUrls: JoinUrl[];
  totp?: { source: JoinSource; canArchiveOrRemove: boolean };
  totpBackups: TotpBackupOption[];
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

const noteLimit = "Combined notes would be too long to import";
// Allow room for encryption within Bitwarden's 10,000-character Notes limit.
const maxNoteBytes = 7_200;

function appendNotes(notes: VaultItem["notes"], extra: VaultItem["notes"]) {
  // Match only whole notes, including those appended by an earlier join.
  if (!extra || (notes && `\n\n${notes}\n\n`.includes(`\n\n${extra}\n\n`))) return notes;
  const combined = notes ? notes + "\n\n" + extra : extra;
  return new TextEncoder().encode(combined).length > maxNoteBytes ? false : combined;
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

function prepareUrls(plan: JoinPlan, verifiedUrls: ReadonlySet<string>, excludedUrls?: ReadonlySet<string>) {
  // Start with every original URL in the main item.
  const finalUrls = [...(plan.main.item.login?.uris ?? [])];

  const addedUrls: JoinResult["addedUrls"] = [];
  let sharedCount = 0;
  const omittedUrls = [...plan.skipped];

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
  return { finalUrls, addedUrls, omittedUrls };
}

// Build notes in approval order. A later approval can reuse an earlier paragraph.
function approvedNotes(vault: DecryptedVault, main: VaultItem, archiveApprovals: ReadonlySet<number>) {
  let notes = main.notes;
  const noteOrder = new Map<number, number>();
  for (const index of archiveApprovals) {
    const next = appendNotes(notes, vault.items[index]?.notes);
    if (next === false) throw new Error("This archive approval is no longer valid.");
    if (next !== notes) noteOrder.set(index, noteOrder.size + 1);
    notes = next;
  }
  return { notes, noteOrder };
}

type Keys = ReturnType<typeof prepareKeys>;

function fieldBlocker(source: JoinSource, reasons: string[], keys: Keys, backupSources: TotpBackups) {
  const blocker = reasons.find(reason => reason !== passkeyWarning && reason !== source.detailDifference);
  if (blocker === "Not all URL records have been preserved") return "Verify this login’s URLs first.";
  if (blocker) return blocker;

  const sameKey = source.entry.item.login?.totp === keys.activeKey;
  const passkeysCovered = !source.passkeys || keys.passkeyPlan.covered.has(source);
  const totpCovered = !source.totp || backupSources.has(source.entry.index) || (source === keys.totpSource && sameKey);
  if (passkeysCovered && totpCovered) return;
  if (!totpCovered && sameKey && source.totp !== "restricted") {
    return "Choose this login as the active TOTP source to copy its fields.";
  }
  return "Copy this login’s keys first.";
}

function prepareDetails(
  main: VaultItem,
  backupFields: Keys["backupFields"],
  { notes, noteOrder }: ReturnType<typeof approvedNotes>,
  excludedFields: ReadonlySet<string>
) {
  const addedFields = [...backupFields];
  const archiveChoices: JoinResult["archiveChoices"] = new Map();
  const customFields: JoinResult["customFields"] = new Map();
  const fields = indexFields();
  main.fields?.forEach(fields.add);
  for (const field of addedFields) fields.add(field);

  function blockFields(source: JoinSource, blocked: string, comparisons?: FieldComparison[]) {
    if (!source.differingFields) return;
    customFields.set(source, {
      count: 0, skipped: 0, blocked,
      comparisons: comparisons ?? (source.entry.item.fields ?? []).map(() => ({ status: "unavailable" })),
    });
  }

  function reviewDetails(source: JoinSource, archive: boolean) {
    const { additions, comparisons, blocked } = planFields(source.entry, fields, excludedFields);
    const sourceNotes = source.entry.item.notes;
    const nextNotes = archive ? notes : appendNotes(notes, sourceNotes);
    // Archive approvals can change note capacity, never the field choices shown in Verify.
    if (source.differingFields && appendNotes(main.notes, sourceNotes) === false) {
      blockFields(source, noteLimit);
      return [noteLimit];
    }
    if (blocked) {
      blockFields(source, blocked, comparisons);
      return [blocked];
    }

    const skipped = comparisons.filter(field => field.status === "skipped").length;
    if (source.differingFields) customFields.set(source, { count: additions.length, skipped, comparisons });
    for (const field of additions) {
      fields.add(field);
      addedFields.push(field);
    }
    const warnings = skipped ? [skippedFieldsLabel(skipped)] : [];
    if (nextNotes === false) warnings.push(noteLimit);
    if (!warnings.length) {
      archiveChoices.set(source, { notes: archive ? noteOrder.has(source.entry.index) : nextNotes !== notes });
    }
    return warnings;
  }

  return { blockFields, reviewDetails, addedFields, customFields, archiveChoices };
}

function prepareSources(
  plan: JoinPlan,
  finalUrls: VaultUri[],
  keys: Keys,
  { action, choice, backupSources, excludedFields, archiveApprovals, approved }: {
    action: DuplicateAction;
    choice?: TotpChoice;
    backupSources: TotpBackups;
    excludedFields: ReadonlySet<string>;
    archiveApprovals: ReadonlySet<number>;
    approved: ReturnType<typeof approvedNotes>;
  }
) {
  const { activeKey, totpSource } = keys;
  const archived: JoinSource[] = [];
  const removed: JoinSource[] = [];
  const retained: JoinResult["retained"] = [];
  const { blockFields, reviewDetails, addedFields, customFields, archiveChoices } =
    prepareDetails(plan.main.item, keys.backupFields, approved, excludedFields);
  const isApproved = (source: JoinSource) => archiveApprovals.has(source.entry.index);
  let canArchiveOrRemove = false;

  function checkTotp(source: JoinSource, reasons: string[]) {
    if (!source.totp) return;
    if (source === totpSource && source.entry.item.login?.totp === activeKey) {
      canArchiveOrRemove = reasons.length === 0;
      if (canArchiveOrRemove && choice?.approvedAction !== action) reasons.push("Kept as a TOTP backup");
    } else {
      reasons.push(source.totp === "conflict" ? "Different TOTP configuration" : "Contains TOTP");
    }
  }

  function reviewSource(source: JoinSource) {
    const reasons = removalReasons(source, finalUrls);
    const blocker = fieldBlocker(source, reasons, keys, backupSources);
    if (blocker) {
      blockFields(source, blocker);
    } else if (source.detailDifference || source.passkeys || backupSources.has(source.entry.index)) {
      const archive = action === "archive" && isApproved(source);
      const warnings = reviewDetails(source, archive);
      if (warnings.length) {
        retained.push({ source, reasons: warnings });
        return;
      }
      if (archive) {
        archived.push(source);
        return;
      }
    }

    checkTotp(source, reasons);
    if (!reasons.length && action === "archive") archived.push(source);
    else if (!reasons.length && action === "remove") removed.push(source);
    else retained.push({ source, reasons: [...new Set(reasons)] });
  }

  for (const source of plan.sources) reviewSource(source);
  if (archiveApprovals.size && (action !== "archive" ||
      [...archiveChoices.keys()].filter(isApproved).length !== archiveApprovals.size)) {
    throw new Error("This archive approval is no longer valid.");
  }
  return { addedFields, notes: approved.notes, archived, removed, retained, canArchiveOrRemove, customFields, archiveChoices };
}

function updateMain(
  main: VaultItem,
  { finalUrls, addedUrls }: ReturnType<typeof prepareUrls>,
  { copyTotp, activeKey, passkeyPlan }: Keys,
  { addedFields, notes }: ReturnType<typeof prepareSources>
): VaultItem {
  if (!addedUrls.length && !copyTotp && !passkeyPlan.active && !addedFields.length && notes === main.notes) return main;
  // Copy the original configuration verbatim, including any otpauth URI parameters.
  return {
    ...main,
    ...(notes !== main.notes && { notes }),
    ...(addedFields.length > 0 && { fields: [...(main.fields ?? []), ...addedFields] }),
    login: {
      ...main.login,
      ...(addedUrls.length > 0 && { uris: finalUrls }),
      ...(copyTotp && { totp: activeKey }),
      ...(passkeyPlan.active && { fido2Credentials: [passkeyPlan.active] }),
    },
  };
}

function updateVault(
  vault: DecryptedVault,
  plan: JoinPlan,
  updatedMain: VaultItem,
  { archived, removed }: ReturnType<typeof prepareSources>
) {
  if (updatedMain === plan.main.item && !archived.length && !removed.length) return vault;
  const items = vault.items.slice();
  items[plan.main.index] = updatedMain;
  if (archived.length) {
    const archivedDate = new Date().toISOString();
    for (const { entry } of archived) items[entry.index] = { ...entry.item, archivedDate };
  }
  return workingCopy(vault, items, new Set(removed.map(({ entry }) => entry.index)));
}

type JoinOptions = {
  mainIndex: number;
  selections: JoinSelection[];
  verifiedUrls?: ReadonlySet<string>;
  action?: DuplicateAction;
  excludedUrls?: ReadonlySet<string>;
  totp?: TotpChoice;
  backupSources?: TotpBackups;
  passkeys?: ReadonlyMap<string, PasskeyChoice>;
  excludedFields?: ReadonlySet<string>;
  archiveApprovals?: ReadonlySet<number>;
};

// Prepare a join without modifying the original vault.
export function prepareAutomaticJoin(vault: DecryptedVault, group: DuplicateGroup, options: JoinOptions): JoinResult {
  if (group.entries.some(entry => vault.items[entry.index] !== entry.item)) {
    throw new Error("The vault has changed. Review the duplicate group again.");
  }

  const {
    mainIndex, selections, action = "archive", verifiedUrls = new Set(), excludedUrls,
    totp: choice, backupSources = new Map(), passkeys = new Map(),
    excludedFields = new Set(), archiveApprovals = new Set(),
  } = options;
  const plan = generateJoinPlan(group, mainIndex, selections);
  const keys = prepareKeys(plan, choice, backupSources, passkeys);
  const urls = prepareUrls(plan, verifiedUrls, excludedUrls);
  const approved = approvedNotes(vault, plan.main.item, archiveApprovals);
  const sources = prepareSources(plan, urls.finalUrls, keys, {
    action, choice, backupSources, excludedFields, archiveApprovals, approved,
  });
  const updatedMain = updateMain(plan.main.item, urls, keys, sources);

  return {
    expectedVault: vault,
    newVault: updateVault(vault, plan, updatedMain, sources),
    plan,
    addedUrls: urls.addedUrls,
    totp: keys.totpSource && { source: keys.totpSource, canArchiveOrRemove: sources.canArchiveOrRemove },
    totpBackups: keys.totpBackups,
    keptPasskeyNumbers: keys.passkeyPlan.keptNumbers,
    passkeys: keys.passkeyPlan.options,
    noteOrder: approved.noteOrder,
    customFields: sources.customFields,
    archiveChoices: sources.archiveChoices,
    omittedUrls: urls.omittedUrls,
    action,
    archived: sources.archived,
    removed: sources.removed,
    retained: sources.retained,
  };
}
