import { parseItemDate } from "../openInBitwarden.ts";
import { additionalData, recordIdentity, urlIdentity } from "./additionalData.ts";
import { isProtectedLogin, parseHttpUrl, type DuplicateGroup } from "./findDuplicates.ts";
import { backupKind, formatItemDate, normalizeValue } from "./joinDuplicates.ts";

export function countLogins(groups: DuplicateGroup[]) {
  // Only edited groups can overlap.
  const seen = groups.some(group => group.selected) ? new Set<number>() : null;
  let related = 0;
  let protectedCount = 0;
  for (const group of groups) {
    if (!seen) {
      related += group.entries.length;
      protectedCount += group.protectedCount;
      continue;
    }
    for (const entry of group.entries) {
      if (seen.has(entry.index)) continue;
      seen.add(entry.index);
      related++;
      if (isProtectedLogin(entry)) protectedCount++;
    }
  }
  return { related, protectedCount };
}

function count(value: unknown) {
  return Array.isArray(value) ? String(value.length) : "—";
}

function repromptLabel(value: unknown) {
  if (value === 1) return "Required";
  if (value === 0) return "Off";
  return "Other";
}

export type CellValue = { label: string; id?: string; detail?: unknown };

// The group comparison shows only these labels. Individual item details can reveal the values.
export function backupLabel(field: { type?: number | null; name?: string | null }) {
  const kind = backupKind(field);
  if (kind) return kind === "passkey" ? "Passkey backup" : "TOTP backup";
}

type ComparisonRow = {
  name: string;
  different: boolean;
  cells: CellValue[][];
};

// Compare original values, even when a hostname, a count or a mask looks identical.
function row(
  name: string,
  values: unknown[],
  format: (value: unknown, i: number, variant?: number) => string,
  options: { reveal?: boolean; variants?: boolean } = {},
): ComparisonRow | null {
  const normalized = values.map(normalizeValue);
  if (normalized.every(value => value === null)) return null;
  const keys = normalized.map(value => {
    if (name === "Websites" && Array.isArray(value)) return JSON.stringify(value.map(urlIdentity));
    if (name === "Passkeys" || name === "Custom fields") return recordIdentity(value);
    return JSON.stringify(value);
  });
  const variants = new Map<string, number>();
  keys.forEach((key, i) => {
    if (normalized[i] !== null && !variants.has(key)) variants.set(key, variants.size + 1);
  });
  const cells = normalized.map((value, i) => {
    if (value === null) return [{ label: "—" }];
    const variant = variants.size > 1 ? variants.get(keys[i]) : undefined;
    const suffix = options.variants && variant ? ` · ${variant}` : "";
    if (!options.reveal) return [{ label: format(value, i, variant) + suffix }];
    // Reveal separate URL, custom field and password history records independently.
    const records = Array.isArray(value) ? value : [value];
    return records.map((detail, index) => {
      const backup = name === "Custom fields" && backupLabel(detail);
      if (backup) return { label: backup + suffix };
      return {
        label: format(detail, index) + suffix,
        id: detail == null ? undefined : `${name}-${i}-${index}`,
        detail,
      };
    });
  });
  return { name, different: keys.some(key => key !== keys[0]), cells };
}

// Compare instants across time zones, but distinguish invalid timestamps from missing ones.
function dateRow(name: string, values: unknown[]) {
  const dates = values.map(parseItemDate);
  return row(name, dates.map((date, i) => date ?? values[i]), (_, i) => formatItemDate(dates[i]));
}

export function comparisonRows({ entries, username }: DuplicateGroup, onlyDifferences: boolean) {
  const items = entries.map(entry => entry.item);
  const rows = [
    username ? null : row("Username", items.map(({ login }) => login?.username?.trim() ? login.username : null), String),
    row("Websites", items.map(item => item.login?.uris),
      url => parseHttpUrl((url as { uri?: unknown })?.uri)?.hostname ?? "Other URL", { reveal: true }),
    row("Password", items.map(item => item.login?.password), () => "••••••••", { reveal: true, variants: true }),
    row("TOTP", items.map(item => item.login?.totp), (_, i) => entries[i].totpLabel),
    row("Passkeys", items.map(item => item.login?.fido2Credentials),
      (keys, _, variant) => variant ? `${count(keys)} · Set ${variant}` : count(keys)),
    row("Notes", items.map(item => item.notes), () => "Present", { reveal: true, variants: true }),
    row("Custom fields", items.map(item => item.fields), (_, i) => `Field ${i + 1}`, { reveal: true, variants: true }),
    row("Password history", items.map(item => item.passwordHistory), (_, i) => `Entry ${i + 1}`, { reveal: true, variants: true }),
    row("Folder", items.map(item => item.folderId), () => "Assigned", { variants: true }),
    row("Password reprompt", items.map(item => item.reprompt), repromptLabel, { variants: true }),
    row("HTTP authentication", items.map(item => item.login?.httpAuthenticationEnabled),
      value => value ? "Enabled" : "Disabled"),
    row("Organization", items.map(item => item.organizationId), () => "Assigned", { variants: true }),
    row("Collections", items.map(item => item.collectionIds), count, { variants: true }),
    row("Attachments", items.map(item => item.attachments), count, { variants: true }),
    row("Additional data", items.map(additionalData), () => "Present", { variants: true }),
    row("Favorite", items.map(item => item.favorite ?? false), value => value ? "Yes" : "No"),
    dateRow("Created", items.map(item => item.creationDate)),
    dateRow("Last modified", items.map(item => item.revisionDate)),
  ];
  return rows.filter((field): field is ComparisonRow => field !== null && (!onlyDifferences || field.different));
}
