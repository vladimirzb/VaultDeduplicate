import type { DecryptedVault, VaultItem } from "@/lib/openInBitwarden";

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
