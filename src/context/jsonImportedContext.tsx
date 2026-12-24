import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { isValidId, type DecryptedVault } from "@/lib/openInBitwarden";
import { countVaultItems, hasUnexportedVaultChanges, indexOriginalItems, recordVaultExport, type VaultState } from "@/lib/vault/vaultState";

// Context shared by the application.
type JsonImportedContext = {
  originalVault: DecryptedVault | null;
  originalsById: ReturnType<typeof indexOriginalItems>;
  canOpenItem: (id: unknown) => boolean;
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
  originalCounts: ReturnType<typeof countVaultItems>;
  currentCounts: ReturnType<typeof countVaultItems>;
  newlyArchivedCount: number;
  removedItemCount: number;
};

const jsonImportedContext = createContext<JsonImportedContext | null>(null);

export function JsonImportedProvider({ children }: { children: ReactNode }) {
  const [vaultState, setVaultState] = useState<VaultState | null>(null);
  const [exportInProgress, setExportInProgress] = useState(false);
  const originalVault = vaultState?.original ?? null;
  const originalsById = useMemo(() => indexOriginalItems(originalVault), [originalVault]);
  const decryptedVault = vaultState?.current ?? null;
  const changeCount = vaultState?.history.length ?? 0;
  const hasChanges = changeCount > 0;

  const originalCounts = useMemo(() => countVaultItems(originalVault), [originalVault]);
  const currentCounts = useMemo(() => decryptedVault === originalVault
    ? originalCounts : countVaultItems(decryptedVault), [decryptedVault, originalVault, originalCounts]);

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

        originalVault,
        originalsById,
        canOpenItem: id => !vaultState?.isDemo && isValidId(id) && !!originalsById.get(id.toLowerCase()),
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
        originalCounts,
        currentCounts,
        newlyArchivedCount: currentCounts.archived - originalCounts.archived,
        removedItemCount: originalCounts.total - currentCounts.total,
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
