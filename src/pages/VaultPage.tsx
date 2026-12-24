import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  Archive,
  Undo2,
  RotateCcw,
  X,
} from "lucide-react";

import { useJsonImported } from "@/context/jsonImportedContext";

import { duplicateGroups, scanInput, type DuplicateGroup, type ScanGroup } from "@/lib/vault/findDuplicates";
import type { DecryptedVault } from "@/lib/openInBitwarden";
import { matchesSearch } from "@/lib/vault/searchVault";
import { describeItemChange } from "@/lib/vault/vaultState";

import DuplicatesPage from "@/pages/DuplicatesPage";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SearchInput } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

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
import { CustomFieldCount, OpenInBitwardenButton } from "@/components/LoginDetails";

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
  const { originalsById } = useJsonImported();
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
        setResult({ vault, groups: duplicateGroups(vault, data, originalsById) });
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
  }, [vault, attempt, originalsById]);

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
    originalCounts,
    currentCounts,
    canOpenItem,
    decryptedVault,
    hasChanges,
    hasUnexportedChanges,
    isDemo,
    changeCount,
    removedItemCount,
    newlyArchivedCount,
    undoChange,
    resetVault,
  } = useJsonImported();

  const [tab, setTab] = useState<Tab>("all");
  const [hasOpenedDuplicates, setHasOpenedDuplicates] = useState(false);
  const [differences, setDifferences] = useState(false);

  const [search, setSearch] = useState("");
  const tableScrollLeft = useRef(0);
  // The shadcn table scrolls inside its wrapper. Save its position across tab switches.
  const rememberTableScroll = useCallback((table: HTMLTableElement | null) => {
    const container = table?.parentElement;
    if (!container) return;
    container.scrollLeft = tableScrollLeft.current;
    return () => { tableScrollLeft.current = container.scrollLeft; };
  }, []);

  const [confirmation, setConfirmation] =
    useState<Confirmation>(null);

  const filteredItems = useMemo(() => {
    if (tab !== "all" || !decryptedVault) return [];
    return decryptedVault.items
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => matchesSearch(item, search));
  }, [tab, decryptedVault, search]);

  const showActions = filteredItems.some(({ item }) => canOpenItem(item.id));

  const totalItems = currentCounts.total;

  const { groups, retry } = useDuplicateScan(hasOpenedDuplicates ? decryptedVault : null);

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
          <p className="whitespace-pre-line text-sm text-muted-foreground not-empty:mt-1" role="status">
            {hasChanges
              ? `${hasUnexportedChanges ? "Unexported changes" : "Exported"} · ${describeItemChange(originalCounts, currentCounts)}`
              : hasUnexportedChanges && "Original vault restored · Different from your last export"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasChanges && (
            <>
              <CompareJsonDialog />
              <Button variant="outline" size="sm" onClick={undoChange}>
                <Undo2 /> Undo
              </Button>
              <Button variant="ghost" size="sm" onClick={requestReset}>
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

      <div className="flex flex-wrap items-center justify-between gap-x-3 border-b">
        <nav className="flex items-center gap-5" aria-label="Vault views">
          <button className="vault-tab" aria-pressed={tab === "all"} onClick={showAll}>
            All items <span>{totalItems}</span>
          </button>
          <button className="vault-tab" aria-pressed={tab === "duplicates"} onClick={showDuplicates}>
            Duplicates {groups && <span>{groups.length}</span>}
          </button>
        </nav>
        {tab === "duplicates" && groups && (
          <Label className="cursor-pointer py-2 font-normal">
            <Checkbox checked={differences} onCheckedChange={value => setDifferences(value === true)} />
            Only differences
          </Label>
        )}
      </div>

      {tab === "all" && (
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

          <div className="overflow-hidden rounded-lg border bg-card">
            <Table ref={rememberTableScroll}>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Name</TableHead>
                  <TableHead scope="col">Type</TableHead>
                  <TableHead scope="col">Username</TableHead>
                  {showActions && <TableHead scope="col" className="text-right">Actions</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredItems.map(({ item, index }) => (
                  <TableRow key={index}>
                    <TableCell className="font-medium [&>span]:ml-2">
                      {item.name}
                      {item.deletedDate ? <span className="text-xs text-muted-foreground">In trash</span>
                        : item.archivedDate != null && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
                            <Archive aria-hidden="true" className="size-3.5" /> Archived
                          </span>
                        )}
                      <CustomFieldCount item={item} />
                    </TableCell>
                    <TableCell className="text-muted-foreground">{getItemType(item.type)}</TableCell>
                    <TableCell className="text-muted-foreground">{item.login?.username || "—"}</TableCell>
                    {showActions && (
                      <TableCell className="text-right">
                        <OpenInBitwardenButton itemId={item.id} />
                      </TableCell>
                    )}
                  </TableRow>
                ))}
                {filteredItems.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={showActions ? 4 : 3}>
                      <div className="flex flex-col items-center gap-3 py-8">
                        <p className="text-muted-foreground">
                          {search.trim() ? "No matching items." : "No items found."}
                        </p>
                        {search.trim() && (
                          <Button variant="outline" size="sm" onClick={() => setSearch("")}>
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
      )}

      {/* Defer scanning until the first visit, then preserve the page across tab switches. */}
      {hasOpenedDuplicates && (
        <div hidden={tab !== "duplicates"}>
          <DuplicatesPage groups={groups} active={tab === "duplicates"} retry={retry} differences={differences} />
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
                : "Discard unexported changes?"}
            </DialogTitle>

            <DialogDescription>
              {confirmation === "reset"
                ? "All automatic joins will be undone and the original vault will be restored."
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
