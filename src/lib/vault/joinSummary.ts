import type { FieldComparison, JoinResult, PasskeyOption } from "./applyJoin";
import type { JoinSource } from "./joinDuplicates";
import type { VaultItem } from "@/lib/openInBitwarden";

type Transfer = {
  kind: "url" | "totp" | "passkey" | "notes" | "fields";
  label: string;
};

export type JoinSummary = {
  main: string;
  urlCount: number;
  archived: number;
  removed: number;
  sources: {
    name: string;
    outcome: "archived" | "removed" | "active";
    transfers: Transfer[];
    reused?: string[];
    fieldActions?: FieldComparison["status"][];
    removal?: { omitted: string[]; matched: string[] };
  }[];
};

// Only called for an approved removal. Different notes, custom fields or
// password histories already prevent removal in the join plan.
function removalDetails(main: VaultItem, source: JoinSource) {
  const item = source.entry.item;
  const omitted: string[] = [];
  if (item.name && item.name !== main.name) omitted.push("login name");
  if (item.folderId && item.folderId !== main.folderId) omitted.push("folder assignment");
  if (item.favorite && !main.favorite) omitted.push("favorite status");
  if (item.id && item.id !== main.id) omitted.push("item ID");
  if (item.creationDate && item.creationDate !== main.creationDate) omitted.push("creation date");
  if (item.revisionDate && item.revisionDate !== main.revisionDate) omitted.push("modification date");

  const matched: string[] = [];
  if (item.notes) matched.push("notes");
  const fields = item.fields?.length;
  if (fields) matched.push(fields === 1 ? "1 custom field" : `${fields} custom fields`);
  if (source.totp === "identical") matched.push("TOTP");
  if (item.passwordHistory?.length) matched.push("password history");
  return { omitted, matched };
}

// Keep only display names and generated labels. The plan also contains credentials
// and references to vault items that the diagram and history don't need.
export function summarizeJoin(result: JoinResult): JoinSummary {
  const archived = new Set(result.archived);
  const removed = new Set(result.removed);
  const totpBackups = new Map(result.totpBackups.filter(key => key.selected).map(key => [key.source, key]));
  const bySource = new Map(result.plan.sources.map(source => [
    source, { unique: 0, shared: [] as number[], keys: [] as PasskeyOption[] },
  ]));
  for (const url of result.addedUrls) {
    for (const source of url.sources) {
      const counts = bySource.get(source)!;
      if (url.sharedNumber) counts.shared.push(url.sharedNumber);
      else counts.unique++;
    }
  }
  for (const key of result.passkeys) bySource.get(key.source)!.keys.push(key);

  return {
    main: result.plan.main.displayName,
    urlCount: result.addedUrls.length,
    archived: archived.size,
    removed: removed.size,
    sources: result.plan.sources.map(source => {
      const outcome = archived.has(source) ? "archived" : removed.has(source) ? "removed" : "active";
      const { unique, shared, keys } = bySource.get(source)!;
      const transfers: Transfer[] = [];
      const add = (kind: Transfer["kind"], label: string) => transfers.push({ kind, label });
      if (unique) add("url", unique === 1 ? "URL" : `${unique} URLs`);
      if (shared.length) add("url", `Shared URL${shared.length === 1 ? "" : "s"} ${shared.join(", ")}`);
      if (result.totp?.source === source && source.totp === "copy") add("totp", "Active TOTP");
      const active = keys.find(key => key.action === "active");
      if (active) add("passkey", `Passkey ${active.number} active`);
      const reused: string[] = [];
      const totp = totpBackups.get(source);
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
      const order = result.noteOrder.get(source.entry.index);
      if (order) add("notes", result.noteOrder.size > 1 ? `Notes ${order} of ${result.noteOrder.size}` : "Notes");
      else if (outcome === "archived" && source.entry.item.notes && result.archiveChoices.has(source)) {
        reused.push("Notes already included");
      }
      const fields = result.customFields.get(source);
      const fieldActions = fields?.comparisons.map(({ status }) =>
        fields.blocked && status !== "matches" ? "unavailable" : status);
      const sharedFields = fieldActions?.filter(status => status === "shared").length;
      if (sharedFields) reused.push(`Shares ${sharedFields} custom field${sharedFields === 1 ? "" : "s"}`);
      if (fields?.count) {
        const renamed = fieldActions?.filter(status => status === "rename").length;
        const label = fields.count === 1 ? "1 custom field" : `${fields.count} custom fields`;
        add("fields", renamed ? `${label} · ${renamed} renamed` : label);
      }
      return {
        name: source.entry.displayName, outcome, transfers,
        ...(fieldActions?.length && { fieldActions }),
        ...(reused.length > 0 && { reused: [...new Set(reused)] }),
        ...(outcome === "removed" && { removal: removalDetails(result.plan.main.item, source) }),
      };
    }),
  };
}
