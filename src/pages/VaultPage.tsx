import { lazy, Suspense, useEffect, useState } from "react";
import { Undo2, RotateCcw, X } from "lucide-react";

import { useJsonImported } from "@/context/jsonImportedContext";
import {
  duplicateGroups, scanInput, selectedLoginGroup, type DetectionMode, type DuplicateGroup, type ScanGroup,
} from "@/lib/vault/findDuplicates";
import type { DecryptedVault } from "@/lib/openInBitwarden";
import { describeItemChange } from "@/lib/vault/vaultState";
import ProgressPage from "@/pages/ProgressPage";
import VaultItems from "@/components/vault/VaultItems";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose,
} from "@/components/ui/dialog";
import VaultJsonDialog from "@/components/vault/VaultJsonDialog";
import ExportVaultDialog from "@/components/vault/ExportVaultDialog";

const DuplicatesPage = lazy(() => import("@/pages/DuplicatesPage"));

type Props = {
  goBack: () => void;
};

type Tab = "all" | "duplicates" | "archived" | "progress";
type Confirmation = "reset" | "back" | null;

function useDuplicateScan(vault: DecryptedVault | null) {
  const { originals } = useJsonImported();
  const [mode, setMode] = useState<DetectionMode>("balanced");
  const [result, setResult] = useState<{
    vault: DecryptedVault; mode: DetectionMode; groups: DuplicateGroup[] | null; edited?: DuplicateGroup[];
  }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!vault) return;
    let worker: Worker | undefined;
    const failed = () => {
      worker?.terminate();
      setResult({ vault, mode, groups: null });
    };
    try {
      worker = new Worker(new URL("../lib/vault/duplicateWorker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }: MessageEvent<ScanGroup[]>) => {
        worker?.terminate();
        setResult({ vault, mode, groups: duplicateGroups(vault, data, originals) });
      };
      worker.onerror = failed;
      worker.onmessageerror = failed;
      worker.postMessage({ buckets: scanInput(vault), mode });
    } catch {
      failed();
    }
    // A late message must never replace results for a different vault or mode.
    return () => {
      if (!worker) return;
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
    };
  }, [vault, mode, attempt, originals]);

  const scan = result?.vault === vault && result.mode === mode ? result : undefined;
  const groups = scan?.edited ?? scan?.groups;
  return {
    mode,
    changeMode(next: DetectionMode) {
      setResult(undefined);
      setMode(next);
    },
    groups,
    editGroup(group: DuplicateGroup, indexes: number[]) {
      if (!vault || !scan || !groups?.includes(group)) return;
      // Keep the accordion identity even if the first login now belongs to another group too.
      const edited = indexes.length < 2 ? groups.filter(g => g !== group) : groups.map(g =>
        g === group ? { ...selectedLoginGroup(vault, indexes, originals), id: group.id } : g);
      setResult({ ...scan, edited });
    },
    restoreGroups: scan?.edited ? () => setResult({ ...scan, edited: undefined }) : undefined,
    retry: () => {
      setResult(undefined);
      setAttempt(attempt + 1);
    },
  };
}

function VaultConfirmation({ confirmation, onClose, onConfirm }: {
  confirmation: Confirmation; onClose: () => void; onConfirm: () => void;
}) {
  const { changeCount, newlyArchivedCount, removedItemCount } = useJsonImported();
  return (
    <Dialog
      open={confirmation !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {confirmation === "reset"
              ? "Reset all changes?"
              : "Discard unexported changes?"}
          </DialogTitle>

          <DialogDescription>
            {confirmation === "reset"
              ? "All joins will be undone and the original vault will be restored."
              : "Closing the vault will discard your unexported changes."}
          </DialogDescription>
        </DialogHeader>

        {confirmation === "reset" && (
          <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
            <div className="flex items-center justify-between text-sm">
              <span>Local changes</span>
              <span className="font-medium tabular-nums">{changeCount}</span>
            </div>
            {newlyArchivedCount > 0 && (
              <div className="flex items-center justify-between text-sm">
                <span>Items to unarchive</span>
                <span className="font-medium tabular-nums">{newlyArchivedCount}</span>
              </div>
            )}
            {removedItemCount > 0 && (
              <div className="flex items-center justify-between text-sm">
                <span>Removed items to restore</span>
                <span className="font-medium tabular-nums">{removedItemCount}</span>
              </div>
            )}
          </div>
        )}

        <p className="text-xs text-muted-foreground">
          Your original JSON, previously exported
          files and online Bitwarden vault will
          not be affected.
        </p>

        <DialogFooter>
          <DialogClose
            render={<Button variant="outline" />}
          >
            Cancel
          </DialogClose>

          <Button
            variant="destructive"
            onClick={onConfirm}
          >
            {confirmation === "reset"
              ? "Reset changes"
              : "Discard and close vault"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function VaultHeader({ goBack, tab }: Props & { tab: Tab }) {
  const {
    originalCounts, currentCounts, hasChanges, hasUnexportedChanges, isDemo, changeCount, undoChange, resetVault,
  } = useJsonImported();
  const [confirmation, setConfirmation] = useState<Confirmation>(null);

  function goBackToHome() {
    if (hasUnexportedChanges) setConfirmation("back");
    else goBack();
  }

  function confirmAction() {
    setConfirmation(null);
    if (confirmation === "reset") resetVault();
    if (confirmation === "back") goBack();
  }

  let changeSummary = "";
  if (hasChanges) {
    const status = hasUnexportedChanges ? "Unexported changes" : "Exported";
    changeSummary = `${status} · ${describeItemChange(originalCounts, currentCounts)}`;
  } else if (hasUnexportedChanges) {
    changeSummary = "Original vault restored · Different from your last export";
  }

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{isDemo ? "Demo vault" : "Bitwarden vault"}</h1>
          <p className="whitespace-pre-line text-sm text-muted-foreground not-empty:mt-1" role="status">
            {changeSummary}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <VaultJsonDialog />
          {hasChanges && (
            <>
              <VaultJsonDialog compare />
              <Button variant="outline" size="sm" onClick={undoChange}>
                <Undo2 /> {tab === "progress" && changeCount > 1 ? "Undo latest" : "Undo"}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmation("reset")}>
                <RotateCcw /> Reset changes
              </Button>
            </>
          )}
          <ExportVaultDialog />
          <Button variant="outline" size="sm" onClick={goBackToHome}>
            <X /> Close vault
          </Button>
        </div>
      </header>
      <VaultConfirmation confirmation={confirmation} onClose={() => setConfirmation(null)} onConfirm={confirmAction} />
    </>
  );
}

export default function VaultPage({ goBack }: Props) {
  const { decryptedVault, currentCounts, hasChanges, changeCount } = useJsonImported();
  const [tab, setTab] = useState<Tab>("all");
  const [hasOpenedDuplicates, setHasOpenedDuplicates] = useState(false);
  const [differences, setDifferences] = useState(false);
  const scan = useDuplicateScan(hasOpenedDuplicates ? decryptedVault : null);

  function showAll() {
    setTab("all");
  }

  function showDuplicates() {
    setHasOpenedDuplicates(true);
    setTab("duplicates");
  }

  if (!decryptedVault) return null;
  return (
    <main className="mx-auto w-full min-w-0 max-w-7xl space-y-4 p-6">
      <VaultHeader goBack={goBack} tab={tab} />
      <div className="flex flex-wrap items-center justify-between gap-x-3 border-b">
        <nav className="flex flex-wrap items-center gap-x-5" aria-label="Vault views">
          <button className="vault-tab" aria-pressed={tab === "all"} onClick={showAll}>
            All items <span>{currentCounts.total}</span>
          </button>
          <button className="vault-tab" aria-pressed={tab === "duplicates"} onClick={showDuplicates}>
            Duplicates {scan.groups && <span>{scan.groups.length}</span>}
          </button>
          <button className="vault-tab" aria-pressed={tab === "archived"} onClick={() => setTab("archived")}>
            Archived <span>{currentCounts.archived}</span>
          </button>
          <button className="vault-tab" aria-pressed={tab === "progress"} onClick={() => setTab("progress")}>
            Progress {hasChanges && <span>{changeCount}</span>}
          </button>
        </nav>
        {tab === "duplicates" && (
          <Label className="cursor-pointer py-2 font-normal">
            <Checkbox checked={differences} onCheckedChange={value => setDifferences(value === true)} />
            Only differences
          </Label>
        )}
      </div>

      <VaultItems vault={decryptedVault} tab={tab === "all" || tab === "archived" ? tab : null} />

      {/* Defer scanning until the first visit, then preserve the page across tab switches. */}
      {hasOpenedDuplicates && (
        <div hidden={tab !== "duplicates"}>
          <Suspense fallback={<p role="status">Scanning for duplicates…</p>}>
            <DuplicatesPage {...scan} active={tab === "duplicates"} differences={differences} />
          </Suspense>
        </div>
      )}

      {tab === "progress" && <ProgressPage />}
    </main>
  );
}
