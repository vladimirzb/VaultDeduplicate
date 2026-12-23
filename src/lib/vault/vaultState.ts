import type { DecryptedVault } from "@/lib/openInBitwarden";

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
