import type { FieldComparison, JoinResult, PasskeyOption } from "./applyJoin";
import type { TotpBackupOption } from "./joinKeys";
import type { JoinSource } from "./joinDuplicates";
import type { VaultItem } from "@/lib/openInBitwarden";
import { urlIdentity } from "./additionalData.ts";

type Transfer = {
  kind: "url" | "totp" | "passkey" | "notes" | "fields";
  label: string;
};

type SkippedTransfers = { urls?: string; totp?: string; passkeys?: string };
type SourceOutcome = "archived" | "removed" | "active";

export type JoinSummary = {
  main: string;
  urlCount: number;
  archived: number;
  removed: number;
  sources: {
    name: string;
    outcome: SourceOutcome;
    transfers: Transfer[];
    reused?: string[];
    skipped?: SkippedTransfers;
    fieldActions?: FieldComparison["status"][];
    removal?: { omitted: string[]; matched: string[] };
  }[];
};

function omittedMetadata(main: VaultItem, item: VaultItem) {
  const omitted: string[] = [];
  if (item.name && item.name !== main.name) omitted.push("login name");
  if (item.folderId && item.folderId !== main.folderId) omitted.push("folder assignment");
  if (item.favorite && !main.favorite) omitted.push("favorite status");
  if (item.id && item.id !== main.id) omitted.push("item ID");
  if (item.creationDate && item.creationDate !== main.creationDate) omitted.push("creation date");
  if (item.revisionDate && item.revisionDate !== main.revisionDate) omitted.push("modification date");
  return omitted;
}

// Only called for an approved removal. Different notes, custom fields or
// password histories already prevent removal in the join plan.
function removalDetails(main: VaultItem, source: JoinSource) {
  const item = source.entry.item;
  const matched: string[] = [];
  if (item.notes) matched.push("notes");
  const fields = item.fields?.length;
  if (fields) matched.push(fields === 1 ? "1 custom field" : `${fields} custom fields`);
  if (source.totp === "identical") matched.push("TOTP");
  if (item.passwordHistory?.length) matched.push("password history");
  return { omitted: omittedMetadata(main, item), matched };
}

function transfersBySource(result: JoinResult) {
  const existingUrls = new Set(result.plan.main.item.login?.uris?.map(urlIdentity));
  const copiedRecords = new Set(result.addedUrls.flatMap(url => url.records));
  const skippedRecords = new Set(result.omittedUrls.flatMap(({ url }) => url.records));

  // Count repeats within this login separately from sharing an address across logins.
  function repeatedUrls(item: VaultItem) {
    const records = item.login?.uris;
    if (!records || records.length < 2) return [];
    const copied = new Map<string, number>();
    const existing = new Map<string, number>();
    for (const record of records) {
      if (skippedRecords.has(record)) continue;
      const key = urlIdentity(record);
      const counts = copiedRecords.has(record) ? copied : existing;
      if (counts === existing && !existingUrls.has(key)) continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const labels: string[] = [];
    for (const counts of [copied, existing]) {
      const groups = [...counts.values()].filter(count => count > 1);
      if (!groups.length) continue;
      const total = groups.reduce((sum, count) => sum + count, 0);
      const kind = groups.length === 1 ? "identical" : "repeated";
      const effect = counts === copied ? `combined into ${groups.length}` : "already on kept login";
      labels.push(`${total} ${kind} URL records ${effect}`);
    }
    return labels;
  }

  const bySource = new Map(result.plan.sources.map(source => [source, {
    unique: 0, omitted: 0, shared: [] as number[], keys: [] as PasskeyOption[],
    reused: repeatedUrls(source.entry.item),
  }]));
  for (const url of result.addedUrls) {
    for (const source of url.sources) {
      const counts = bySource.get(source)!;
      if (url.sharedNumber) counts.shared.push(url.sharedNumber);
      else counts.unique++;
    }
  }
  for (const { url } of result.omittedUrls) {
    for (const source of url.sources) bySource.get(source)!.omitted++;
  }
  for (const key of result.passkeys) bySource.get(key.source)!.keys.push(key);

  return bySource;
}

function skippedTransfers(source: JoinSource, omitted: number, keys: PasskeyOption[], coveredKeys: Set<string>) {
  const skipped: SkippedTransfers = {};
  if (omitted) skipped.urls = `${omitted} URL${omitted === 1 ? "" : "s"} skipped`;
  if (source.totp && source.totp !== "identical" && !coveredKeys.has(source.entry.totpLabel)) {
    skipped.totp = `TOTP skipped · ${source.entry.totpLabel}`;
  }
  const repeated = new Set(keys.map(key => key.number)).size < keys.length;
  const untouched = keys.flatMap((key, index) => {
    if (key.action !== "unchanged") return [];
    const label = repeated ? `${key.number} (entry ${index + 1})` : key.number;
    return [label];
  });
  if (untouched.length) skipped.passkeys = `Passkey${untouched.length === 1 ? "" : "s"} ${untouched.join(", ")} skipped`;
  return skipped;
}

type AddTransfer = (kind: Transfer["kind"], label: string) => void;

function addBackups(totp: TotpBackupOption | undefined, keys: PasskeyOption[], add: AddTransfer, reused: string[]) {
  if (totp?.fieldName) add("totp", "TOTP backup");
  if (totp?.existing) reused.push("TOTP uses existing backup");
  if (totp?.shared) reused.push("TOTP shares new backup");
  const backups: number[] = [];
  for (const key of keys) {
    if (key.fieldName) backups.push(key.number);
    if (key.action !== "backup" || !key.reusedBackup) continue;
    const name = `Passkey ${key.number}`;
    reused.push(name + (key.reusedBackup === "shared" ? " shares new backup" : " uses existing backup"));
  }
  if (backups.length > 1) add("passkey", `Passkeys ${backups.join(", ")} backed up`);
  else if (backups.length) add("passkey", `Passkey ${backups[0]} backup`);
}

// Keep only display names and generated labels. The plan also contains credentials
// and references to vault items that the diagram and history don't need.
export function summarizeJoin(result: JoinResult): JoinSummary {
  const archived = new Set(result.archived);
  const removed = new Set(result.removed);
  const bySource = transfersBySource(result);
  const totpBackups = new Map(result.totpBackups.filter(key => key.selected).map(key => [key.source, key]));
  const coveredKeys = new Set([...totpBackups.keys()].map(source => source.entry.totpLabel));
  if (result.totp) coveredKeys.add(result.totp.source.entry.totpLabel);

  function addUrlsAndSignIn(source: JoinSource, add: AddTransfer) {
    const { unique, shared, keys } = bySource.get(source)!;
    if (unique) add("url", unique === 1 ? "URL" : `${unique} URLs`);
    if (shared.length) add("url", `Shared URL${shared.length === 1 ? "" : "s"} ${shared.join(", ")}`);
    if (result.totp?.source === source && source.totp === "copy") add("totp", "Active TOTP");
    const active = keys.find(key => key.action === "active");
    if (active) add("passkey", `Passkey ${active.number} active`);
  }

  function addFields(source: JoinSource, add: AddTransfer, reused: string[]) {
    const fields = result.customFields.get(source);
    const fieldActions = fields?.comparisons.map(({ status }) =>
      fields.blocked && status !== "matches" ? "unavailable" : status);
    const sharedFields = fieldActions?.filter(status => status === "shared").length;
    if (sharedFields) reused.push(`Shares ${sharedFields} custom field${sharedFields === 1 ? "" : "s"}`);
    if (fields?.count) {
      const renamed = fieldActions?.filter(status => status === "rename").length;
      let label = fields.count === 1 ? "1 custom field" : `${fields.count} custom fields`;
      if (renamed) {
        const action = fields.count === 1 ? "Renamed" : `${renamed} renamed`;
        label += ` · ${action} to avoid ${renamed === 1 ? "conflict" : "conflicts"}`;
      }
      add("fields", label);
    }
    return fieldActions;
  }

  return {
    main: result.plan.main.displayName,
    urlCount: result.addedUrls.length,
    archived: archived.size,
    removed: removed.size,
    sources: result.plan.sources.map(source => {
      let outcome: SourceOutcome = "active";
      if (archived.has(source)) outcome = "archived";
      else if (removed.has(source)) outcome = "removed";
      const { omitted, keys, reused } = bySource.get(source)!;
      const skipped = skippedTransfers(source, omitted, keys, coveredKeys);
      const transfers: Transfer[] = [];
      const add: AddTransfer = (kind, label) => transfers.push({ kind, label });
      addUrlsAndSignIn(source, add);
      addBackups(totpBackups.get(source), keys, add, reused);
      const order = result.noteOrder.get(source.entry.index);
      if (order) add("notes", result.noteOrder.size > 1 ? `Notes ${order} of ${result.noteOrder.size}` : "Notes");
      else if (outcome === "archived" && source.entry.item.notes && result.archiveChoices.has(source)) {
        reused.push("Notes already included");
      }
      const fieldActions = addFields(source, add, reused);
      return {
        name: source.entry.displayName, outcome, transfers,
        ...(Object.keys(skipped).length && { skipped }),
        ...(fieldActions?.length && { fieldActions }),
        ...(reused.length > 0 && { reused: [...new Set(reused)] }),
        ...(outcome === "removed" && { removal: removalDetails(result.plan.main.item, source) }),
      };
    }),
  };
}
