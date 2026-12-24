import type { DecryptedVault, VaultItem } from "@/lib/openInBitwarden";

export function countVaultItems(vault: DecryptedVault | null) {
  const items = vault?.items ?? [];
  let archived = 0;
  let trashed = 0;
  for (const item of items) {
    if (item.deletedDate) trashed++;
    else if (item.archivedDate != null) archived++;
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

// Keep repeated IDs ambiguous even if only one copy remains after a local join.
export function indexOriginalItems(vault: DecryptedVault | null) {
  const byId = new Map<string, VaultItem | null>();
  for (const item of vault?.items ?? []) {
    const id = item.id?.toLowerCase();
    if (id) byId.set(id, byId.has(id) ? null : item);
  }
  return byId;
}

// Original vault, working vault and previous snapshots.
export type VaultState = {
  original: DecryptedVault;
  current: DecryptedVault;
  history: DecryptedVault[];
  lastExportedVault: DecryptedVault | null;
  isDemo: boolean;
};

export function hasUnexportedVaultChanges(state: VaultState | null): boolean {
  return state !== null && state.current !== (state.lastExportedVault ?? state.original);
}

export function recordVaultExport(
  state: VaultState | null,
  original: DecryptedVault,
  exportedVault: DecryptedVault
): VaultState | null {
  if (state?.original !== original || state.lastExportedVault === exportedVault) return state;
  return { ...state, lastExportedVault: exportedVault };
}
