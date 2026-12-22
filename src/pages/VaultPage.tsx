import { useEffect, useMemo, useState } from "react";

import {
  Undo2,
  RotateCcw,
  X,
} from "lucide-react";

import { useJsonImported } from "@/context/jsonImportedContext";

import { duplicateGroups, scanInput, type DuplicateGroup, type ScanGroup } from "@/lib/vault/findDuplicates";
import { isValidId, type DecryptedVault } from "@/lib/openInBitwarden";
import { matchesSearch } from "@/lib/vault/searchVault";

import DuplicatesPage from "@/pages/DuplicatesPage";


import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/input";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import CompareJsonDialog from "@/components/dialogs/CompareJsonDialog";
import ExportVaultDialog from "@/components/dialogs/ExportVaultDialog";
import { OpenInBitwardenButton } from "@/components/LoginDetails";

type Props = {
  goBack: () => void;
};

type Tab = "all" | "duplicates";
type Confirmation = "reset" | "back" | null;

const itemTypes: Record<number, string> = {
  1: "Login",
  2: "Secure note",
  3: "Card",
  4: "Identity",
  5: "SSH key",
};

function getItemType(type: number): string {
  return itemTypes[type] ?? "Unknown";
}

function useDuplicateScan(vault: DecryptedVault | null) {
  const [result, setResult] = useState<{ vault: DecryptedVault; groups: DuplicateGroup[] | null }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!vault) return;
    let worker: Worker | undefined;
    const failed = () => {
      worker?.terminate();
      setResult({ vault, groups: null });
    };
    try {
      worker = new Worker(new URL("../lib/vault/duplicateWorker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }: MessageEvent<ScanGroup[]>) => {
        worker?.terminate();
        setResult({ vault, groups: duplicateGroups(vault, data) });
      };
      worker.onerror = failed;
      worker.onmessageerror = failed;
      worker.postMessage(scanInput(vault));
    } catch {
      failed();
    }
    // Discard late messages from a prior snapshot after a join, Undo, Reset or close.
    return () => {
      if (!worker) return;
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
    };
  }, [vault, attempt]);

  return {
    groups: result?.vault === vault ? result.groups : undefined,
    retry: () => {
      setResult(undefined);
      setAttempt(attempt + 1);
    },
  };
}

export default function VaultPage({ goBack }: Props) {
  const {
    originalVault,
    decryptedVault,
    hasChanges,
    hasUnexportedChanges,
    isDemo,
    changeCount,
    removedItemCount,
    canUndo,
    undoChange,
    resetVault,
  } = useJsonImported();

  const [tab, setTab] =
    useState<Tab>("all");
  const [hasOpenedDuplicates, setHasOpenedDuplicates] = useState(false);

  const [search, setSearch] =
    useState("");

  const [confirmation, setConfirmation] =
    useState<Confirmation>(null);

  // Filter the current working vault.
  const filteredItems = useMemo(() => {
    const items = decryptedVault?.items ?? [];

    return items
      .map((item, index) => {
        return { item, index };
      })
      .filter(({ item }) => {
        return matchesSearch(item, search);
      });
  }, [decryptedVault, search]);

  const showActions = !isDemo && filteredItems.some(({ item }) => isValidId(item.id));

  // Working vault statistics.
  const originalTotal =
    originalVault?.items.length ?? 0;

  const totalItems =
    decryptedVault?.items.length ?? 0;

  const { groups, retry } = useDuplicateScan(hasOpenedDuplicates ? decryptedVault : null);

  function clearSearch() {
    setSearch("");
  }

  function showAll() {
    setTab("all");
  }

  function showDuplicates() {
    setHasOpenedDuplicates(true);
    setTab("duplicates");
  }

  // Prevent accidentally leaving a modified vault.
  function goBackToHome() {
    if (hasUnexportedChanges) {
      setConfirmation("back");
      return;
    }

    goBack();
  }

  function requestReset() {
    if (!hasChanges) {
      return;
    }

    setConfirmation("reset");
  }

  function closeConfirmation() {
    setConfirmation(null);
  }

  function confirmAction() {
    const action = confirmation;

    setConfirmation(null);

    if (action === "reset") {
      resetVault();
      return;
    }

    if (action === "back") {
      goBack();
    }
  }

  if (!decryptedVault) {
    return null;
  }

  return (
    <main className="mx-auto w-full min-w-0 max-w-7xl space-y-4 p-6">

      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{isDemo ? "Demo vault" : "Bitwarden vault"}</h1>
          <p className="mt-1 text-sm text-muted-foreground" role="status">
            {hasChanges || hasUnexportedChanges
              ? `${originalTotal} → ${totalItems} items · ${removedItemCount} removed · ${hasUnexportedChanges ? "Unexported changes" : "Exported"}`
              : isDemo ? "Sample data only. You can try changes and undo them." : "Your original file stays unchanged."}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={goBackToHome}>
          <X /> Close vault
        </Button>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b">
        <nav className="flex items-center gap-5" aria-label="Vault views">
          <button className="vault-tab" aria-pressed={tab === "all"} onClick={showAll}>
            All items <span>{totalItems}</span>
          </button>
          <button className="vault-tab" aria-pressed={tab === "duplicates"} onClick={showDuplicates}>
            Duplicates {groups && <span>{groups.length}</span>}
          </button>
        </nav>
        <div className="flex flex-wrap items-center gap-2 pb-2">
          {hasChanges && <CompareJsonDialog />}
          {canUndo && <Button variant="outline" size="sm" onClick={undoChange}>
            <Undo2 /> Undo
          </Button>}
          {hasChanges && <Button variant="ghost" size="sm" onClick={requestReset}>
            <RotateCcw /> Reset changes
          </Button>}
          <ExportVaultDialog />
        </div>
      </div>

      <div hidden={tab !== "all"}>
        <section className="min-w-0 space-y-4">
          <SearchInput
            className="w-full bg-card"
            label="Search vault"
            placeholder="Search vault..."
            value={search}
            onChange={setSearch}
          />

          {search.trim() && (
            <p role="status" className="text-sm font-medium text-muted-foreground">
              {filteredItems.length} of {totalItems} {totalItems === 1 ? "item" : "items"}
            </p>
          )}

          {/* Working vault items */}
          <div className="overflow-hidden rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    Name
                  </TableHead>

                  <TableHead>
                    Type
                  </TableHead>

                  <TableHead>
                    Username
                  </TableHead>

                  {showActions && <TableHead className="text-right">Actions</TableHead>}
                </TableRow>
              </TableHeader>

              <TableBody>
                {filteredItems.map(({ item, index }) => {
                  return (
                    <TableRow key={index}>
                      <TableCell className="font-medium">
                        {item.name}
                      </TableCell>

                      <TableCell className="text-muted-foreground">
                        {getItemType(item.type)}
                      </TableCell>

                      <TableCell className="text-muted-foreground">
                        {item.login?.username || "—"}
                      </TableCell>

                      {showActions && (
                        <TableCell className="text-right">
                          <OpenInBitwardenButton itemId={item.id} />
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}

                {/* Empty search results */}
                {filteredItems.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={showActions ? 4 : 3}>
                      <div className="flex flex-col items-center gap-3 py-8">
                        <p className="text-muted-foreground">
                          {search.trim()
                            ? "No matching items."
                            : "No items found."}
                        </p>

                        {search.trim() && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={clearSearch}
                          >
                            Clear search
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </section>
      </div>

      {/* Defer scanning until the first visit, then preserve the page across tab switches. */}
      {hasOpenedDuplicates && (
        <div hidden={tab !== "duplicates"}>
          <DuplicatesPage groups={groups} active={tab === "duplicates"} retry={retry} />
        </div>
      )}

      {/* Confirm destructive local actions. */}
      <Dialog
        open={confirmation !== null}
        onOpenChange={(open) => {
          if (!open) {
            closeConfirmation();
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirmation === "reset"
                ? "Reset all changes?"
                : "Discard local changes?"}
            </DialogTitle>

            <DialogDescription>
              {confirmation === "reset"
                ? "All automatic joins will be undone and the original vault will be restored."
                : "Closing the vault will discard your unexported changes."}
            </DialogDescription>
          </DialogHeader>

          {/* Changes summary */}
          <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
            <div className="flex items-center justify-between text-sm">
              <span>
                Local changes
              </span>

              <span className="font-medium tabular-nums">
                {changeCount}
              </span>
            </div>

            <div className="flex items-center justify-between text-sm">
              <span>
                Items to restore
              </span>

              <span className="font-medium tabular-nums">
                {removedItemCount}
              </span>
            </div>
          </div>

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
              onClick={confirmAction}
            >
              {confirmation === "reset"
                ? "Reset changes"
                : "Discard and close vault"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
