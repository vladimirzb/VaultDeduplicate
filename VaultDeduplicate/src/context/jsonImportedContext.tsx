import {
  createContext,
  useContext,
  useState,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { BitwardenVault, DecryptedVault } from "@/lib/openInBitwarden";

// Original vault, working vault and previous snapshots.
type VaultState = {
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

// Context shared by the application.
type JsonImportedContext = {
  jsonImported: BitwardenVault | null;
  setJsonImported: Dispatch<SetStateAction<BitwardenVault | null>>;
  originalVault: DecryptedVault | null;
  decryptedVault: DecryptedVault | null;
  setDecryptedVault: (vault: DecryptedVault | null, isDemo?: boolean) => void;
  applyVaultChanges: (expectedVault: DecryptedVault, newVault: DecryptedVault) => void;
  undoChange: () => void;
  resetVault: () => void;
  markVaultExported: (original: DecryptedVault, exportedVault: DecryptedVault) => void;
  hasUnexportedChanges: boolean;
  isDemo: boolean;
  exportInProgress: boolean;
  setExportInProgress: (busy: boolean) => void;
  hasChanges: boolean;
  changeCount: number;
  removedItemCount: number;
  canUndo: boolean;
};

const jsonImportedContext = createContext<JsonImportedContext | null>(null);

export function JsonImportedProvider({ children }: { children: ReactNode }) {
  const [jsonImported, setJsonImported] = useState<BitwardenVault | null>(null);
  const [vaultState, setVaultState] = useState<VaultState | null>(null);
  const [exportInProgress, setExportInProgress] = useState(false);
  const originalVault = vaultState?.original ?? null;
  const decryptedVault = vaultState?.current ?? null;
  const changeCount = vaultState?.history.length ?? 0;
  const hasChanges = changeCount > 0;

  const removedItemCount =
    (originalVault?.items.length ?? 0) -
    (decryptedVault?.items.length ?? 0);

  // Start a new editing session after importing or decrypting.
  function setDecryptedVault(vault: DecryptedVault | null, isDemo = false) {
    setVaultState(
      vault === null ? null : {
        original: vault, current: vault, history: [], lastExportedVault: null, isDemo,
      }
    );
  }

  function markVaultExported(original: DecryptedVault, exportedVault: DecryptedVault) {
    setVaultState((previousState) => recordVaultExport(previousState, original, exportedVault));
  }

  // Apply an immutable update and preserve the previous state.
  function applyVaultChanges(expectedVault: DecryptedVault, newVault: DecryptedVault) {
    setVaultState((previousState) => {
      if (
        !previousState ||
        previousState.current !== expectedVault ||
        previousState.current === newVault
      ) {
        return previousState;
      }

      return {
        ...previousState,
        current: newVault,
        history: [...previousState.history, previousState.current],
      };
    });
  }

  // Restore the previous working vault.
  function undoChange() {
    setVaultState((previousState) => {
      if (!previousState || previousState.history.length === 0) {
        return previousState;
      }

      const { history } = previousState;
      return {
        ...previousState,
        current: history[history.length - 1],
        history: history.slice(0, -1),
      };
    });
  }

  // Discard all local changes and restore the original vault.
  function resetVault() {
    setVaultState((previousState) => {
      if (!previousState) {
        return null;
      }

      return {
        ...previousState,
        current: previousState.original,
        history: [],
      };
    });
  }

  return (
    <jsonImportedContext.Provider
      value={{
        jsonImported,
        setJsonImported,

        originalVault,
        decryptedVault,
        setDecryptedVault,

        applyVaultChanges,
        undoChange,
        resetVault,
        markVaultExported,

        hasChanges,
        hasUnexportedChanges: hasUnexportedVaultChanges(vaultState),
        isDemo: vaultState?.isDemo ?? false,
        exportInProgress,
        setExportInProgress,
        changeCount,
        removedItemCount,
        canUndo: hasChanges,
      }}
    >
      {children}
    </jsonImportedContext.Provider>
  );
}

// Access the vault from any component inside the provider.
export function useJsonImported() {
  const context = useContext(jsonImportedContext);

  if (!context) {
    throw new Error("useJsonImported must be used within JsonImportedProvider");
  }

  return context;
}
