import type { DecryptedVault, VaultItem } from "@/lib/openInBitwarden";
import type { JoinSummary } from "./joinSummary";

export function isArchivedItem(item: VaultItem) {
  return !item.deletedDate && item.archivedDate != null;
}

export function countVaultItems(vault: DecryptedVault | null) {
  const items = vault?.items ?? [];
  let archived = 0;
  let trashed = 0;
  for (const item of items) {
    if (item.deletedDate) trashed++;
    else if (isArchivedItem(item)) archived++;
  }
  return { total: items.length, active: items.length - archived - trashed, archived, trashed };
}

type ItemCounts = ReturnType<typeof countVaultItems>;

export function describeItemChange(before: ItemCounts, after: ItemCounts) {
  const removed = before.total - after.total;
  if (!after.archived && !after.trashed) return `${before.total} → ${after.total} items · ${removed} removed`;
  const trash = after.trashed ? ` · ${after.trashed} in trash` : "";
  if (before.archived) {
    return `${before.active} → ${after.active} active · ${after.archived - before.archived} newly archived · ${removed} removed\n` +
      `${after.total} total items · ${after.archived} archived overall${trash}`;
  }
  return `${before.active} → ${after.active} active · ${after.archived} archived${trash} · ${after.total} total · ${removed} removed`;
}

export function compactLoginName(name: string) {
  const maxLength = 24;
  const tailLength = 10;
  if (name.length <= maxLength) return name;
  const chars = Array.from(name);
  if (chars.length <= maxLength) return name;
  const suffix = name.match(/ · Item \d{1,10}$/i)?.[0];
  const prefixLength = maxLength - 1 - (suffix?.length ?? tailLength);
  const prefix = chars.slice(0, prefixLength).join("");
  if (suffix) return prefix.trimEnd() + "…" + suffix;
  return prefix + "…" + chars.slice(-tailLength).join("");
}

function numberedName(name: string, index: number) {
  return name ? `${name} · Item ${index + 1}` : `Item ${index + 1}`;
}

// A join never reorders the survivors. Keep their import positions outside the exported JSON.
const origins = new WeakMap<DecryptedVault, { original: DecryptedVault; positions?: number[] }>();

export function workingCopy(vault: DecryptedVault, items: VaultItem[], removed: Set<number>) {
  const origin = origins.get(vault) ?? { original: vault };
  const next = { ...vault, items };
  if (removed.size) {
    const positions: number[] = [];
    next.items = items.filter((_, i) => {
      if (removed.has(i)) return false;
      positions.push(origin.positions?.[i] ?? i);
      return true;
    });
    origins.set(next, { original: origin.original, positions });
  } else {
    origins.set(next, origin);
  }
  return next;
}

export function originalIndex(vault: DecryptedVault, index: number) {
  return origins.get(vault)?.positions?.[index] ?? index;
}

export function indexOriginalItems(vault: DecryptedVault | null) {
  const items = vault ? (origins.get(vault)?.original ?? vault).items : [];
  const byId = new Map<string, VaultItem | null>();
  for (const item of items) {
    const id = item.id?.toLowerCase();
    if (id) byId.set(id, byId.has(id) ? null : item);
  }
  return { items, byId, displayNames: uniqueDisplayNames(items) };
}

function uniqueDisplayNames(items: VaultItem[]) {
  const labels = new Map<string, number>();
  const multiKeyNames = new Set<string>();
  const names = items.map(item => item.name.trim().replace(/\s+/g, " ").normalize());
  const labelKey = (name: string) => compactLoginName(name).toLowerCase();
  for (const [index, item] of items.entries()) {
    const keys = item.login?.fido2Credentials?.length ?? 0;
    // Reserve literal and generated labels, including ones shortened in the diagram.
    for (const label of [names[index], numberedName(names[index], index)]) {
      if (keys > 1) multiKeyNames.add(label.toLowerCase());
      const short = labelKey(label);
      labels.set(short, (labels.get(short) ?? 0) + 1);
    }
  }
  // A literal name can also equal another login's generated passkey option.
  for (const name of names) {
    const key = name.match(/^(.*) · Passkey [1-9]\d*$/i);
    if (key && multiKeyNames.has(key[1].toLowerCase())) {
      labels.delete(labelKey(key[1]));
      labels.delete(labelKey(name));
    }
  }
  return names.map((name, i) =>
    name && labels.get(labelKey(name)) === 1 ? name : numberedName(name, i));
}

// Original vault, working vault and previous snapshots.
export type VaultState = {
  original: DecryptedVault;
  current: DecryptedVault;
  history: { previous: DecryptedVault; activeBefore: number; join: JoinSummary }[];
  lastExportedVault: DecryptedVault | null;
  isDemo: boolean;
};

export function hasUnexportedVaultChanges(state: VaultState | null): boolean {
  if (!state) return false;
  const { current } = state;
  const saved = state.lastExportedVault ?? state.original;
  if (current === saved) return false;
  if (current.items.length !== saved.items.length) return true;
  // Undo followed by the same join can recreate a saved record. Skip shared data.
  const differs = (a: unknown, b: unknown) => a !== b && JSON.stringify(a) !== JSON.stringify(b);
  const keys = Object.keys(current);
  const savedKeys = Object.keys(saved);
  return keys.length !== savedKeys.length ||
    keys.some((key, i) => key !== savedKeys[i] || (key !== "items" && differs(current[key], saved[key]))) ||
    current.items.some((item, i) => differs(item, saved.items[i]));
}

export function recordVaultExport(
  state: VaultState | null,
  original: DecryptedVault,
  exportedVault: DecryptedVault
): VaultState | null {
  if (state?.original !== original || state.lastExportedVault === exportedVault) return state;
  return { ...state, lastExportedVault: exportedVault };
}
