import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  Archive,
  ChevronRight,
  Undo2,
  RotateCcw,
  X,
} from "lucide-react";

import { useJsonImported } from "@/context/jsonImportedContext";

import {
  duplicateGroups, isActiveLogin, scanInput, selectedLoginGroup, type DetectionMode, type DuplicateGroup, type ScanGroup,
} from "@/lib/vault/findDuplicates";
import { parseItemDate, type DecryptedVault, type VaultItem } from "@/lib/openInBitwarden";
import { formatItemDate } from "@/lib/vault/joinDuplicates";
import { matchesSearch } from "@/lib/vault/searchVault";
import { describeItemChange, isArchivedItem, originalIndex } from "@/lib/vault/vaultState";

import ProgressPage from "@/pages/ProgressPage";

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
import VaultJsonDialog from "@/components/dialogs/VaultJsonDialog";
import ExportVaultDialog from "@/components/dialogs/ExportVaultDialog";
import ItemDetailsDialog from "@/components/dialogs/ItemDetailsDialog";
import JoinDuplicatesDialog from "@/components/dialogs/JoinDuplicatesDialog";
import { LoginIndicators, OpenInBitwardenButton } from "@/components/LoginDetails";
import { PageControls, pageRange } from "@/components/PageControls";

const DuplicatesPage = lazy(() => import("@/pages/DuplicatesPage"));

type Props = {
  goBack: () => void;
};

type Tab = "all" | "duplicates" | "archived" | "progress";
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

export default function VaultPage({ goBack }: Props) {
  const {
    originals,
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
  const [selected, setSelected] = useState<{ item: VaultItem; name: string } | null>(null);
  const [joinIndexes, setJoinIndexes] = useState(() => new Set<number>());

  // A removal can shift every subsequent index in the working copy.
  useLayoutEffect(() => {
    setJoinIndexes(previous => previous.size ? new Set() : previous);
  }, [decryptedVault]);

  const archivedOnly = tab === "archived";
  const allView = useState({ search: "", page: 1 });
  const archivedView = useState({ search: "", page: 1 });
  const [{ search, page }, setView] = archivedOnly ? archivedView : allView;
  const setSearch = (search: string) => setView({ search, page: 1 });
  const searchLabel = archivedOnly ? "Search archived items" : "Search vault";
  const tableScrollLeft = useRef({ all: 0, archived: 0 });
  // The shadcn table scrolls inside its wrapper. Save its position across tab switches.
  const rememberTableScroll = useCallback((table: HTMLTableElement | null) => {
    const container = table?.parentElement;
    if (!container || (tab !== "all" && tab !== "archived")) return;
    container.scrollLeft = tableScrollLeft.current[tab];
    return () => { tableScrollLeft.current[tab] = container.scrollLeft; };
  }, [tab]);

  const [confirmation, setConfirmation] =
    useState<Confirmation>(null);

  const filteredItems = useMemo(() => {
    if (!decryptedVault || (tab !== "all" && !archivedOnly)) return [];
    const rows = [];
    for (const [index, item] of decryptedVault.items.entries()) {
      if (archivedOnly && !isArchivedItem(item)) continue;
      const position = originalIndex(decryptedVault, index);
      const name = originals.displayNames[position];
      if (!matchesSearch(item, search, name)) continue;
      rows.push({ item, index, position, name, archivedAt: archivedOnly ? parseItemDate(item.archivedDate)! : "" });
    }
    if (archivedOnly) rows.sort((a, b) => a.archivedAt < b.archivedAt ? 1 : a.archivedAt > b.archivedAt ? -1 : 0);
    return rows;
  }, [tab, archivedOnly, decryptedVault, originals, search]);

  const showActions = filteredItems.some(({ item }) => canOpenItem(item.id));
  const { pages, currentPage, start, end } = pageRange(page, filteredItems.length);

  // Opening item details should leave the visible table untouched.
  const visibleRows = useMemo(() =>
    filteredItems.slice(start, end).map(({ item, index, position, archivedAt, name }) => (
      <TableRow key={position} data-state={!archivedOnly && joinIndexes.has(index) ? "selected" : undefined}>
        {!archivedOnly && (
          <TableCell className="pl-3">
            {isActiveLogin(item) && (
              <Checkbox aria-label={`Select ${name} for join`} checked={joinIndexes.has(index)}
                onCheckedChange={checked => setJoinIndexes(previous => {
                  const next = new Set(previous);
                  if (checked) next.add(index);
                  else next.delete(index);
                  return next;
                })} />
            )}
          </TableCell>
        )}
        <TableCell className="min-w-44 font-medium">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Button variant="link" size="sm" className="-my-1 h-7 px-0 text-sm"
              aria-haspopup="dialog" onClick={() => setSelected({ item, name })}>
              {name}
              <ChevronRight aria-hidden="true" className="size-3.5" />
            </Button>
            <LoginIndicators item={item} />
          </div>
        </TableCell>
        {!archivedOnly && (
          <TableCell className="text-muted-foreground">
            {isArchivedItem(item) ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-1 text-xs font-medium text-primary">
                <Archive aria-hidden="true" className="size-3.5" /> Archived
              </span>
            ) : item.deletedDate ? "In trash" : "Active"}
          </TableCell>
        )}
        <TableCell className="text-muted-foreground">{getItemType(item.type)}</TableCell>
        <TableCell className="text-muted-foreground">{item.login?.username || "—"}</TableCell>
        {archivedOnly && (
          <TableCell className="text-muted-foreground">
            <time dateTime={item.archivedDate!}>{formatItemDate(archivedAt)}</time>
          </TableCell>
        )}
        {showActions && (
          <TableCell className="text-right">
            <OpenInBitwardenButton itemId={item.id} />
          </TableCell>
        )}
      </TableRow>
    )), [filteredItems, start, end, archivedOnly, showActions, joinIndexes]);

  const totalItems = archivedOnly ? currentCounts.archived : currentCounts.total;

  const scan = useDuplicateScan(hasOpenedDuplicates ? decryptedVault : null);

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
          <VaultJsonDialog />
          {hasChanges && (
            <>
              <VaultJsonDialog compare />
              <Button variant="outline" size="sm" onClick={undoChange}>
                <Undo2 /> {tab === "progress" && changeCount > 1 ? "Undo latest" : "Undo"}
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
        <nav className="flex flex-wrap items-center gap-x-5" aria-label="Vault views">
          <button className="vault-tab" aria-pressed={tab === "all"} onClick={showAll}>
            All items <span>{currentCounts.total}</span>
          </button>
          <button className="vault-tab" aria-pressed={tab === "duplicates"} onClick={showDuplicates}>
            Duplicates {scan.groups && <span>{scan.groups.length}</span>}
          </button>
          <button className="vault-tab" aria-pressed={archivedOnly} onClick={() => setTab("archived")}>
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

      {archivedOnly && !currentCounts.archived ? (
        <section className="space-y-1 rounded-xl border bg-card p-8 text-center text-sm" role="status">
          <h2 className="font-semibold">No archived items</h2>
          <p className="text-muted-foreground">Items archived before import or during a join will appear here.</p>
        </section>
      ) : (tab === "all" || archivedOnly) && (
        <section className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <SearchInput
              className="min-w-48 flex-1 bg-card"
              label={searchLabel}
              placeholder={searchLabel + "..."}
              value={search}
              onChange={setSearch}
            />
            <PageControls label="Item pages" page={currentPage} pages={pages} onChange={page => setView({ search, page })} />
            {!archivedOnly && (
              <div className="flex items-center gap-2">
                {joinIndexes.size > 0 && <>
                  <span role="status" className="text-sm tabular-nums">{joinIndexes.size} selected</span>
                  <Button variant="ghost" size="sm" onClick={() => setJoinIndexes(new Set())}>Clear selection</Button>
                </>}
                <JoinDuplicatesDialog indexes={joinIndexes} />
              </div>
            )}
          </div>

          {search.trim() && (
            <p role="status" className="text-sm font-medium text-muted-foreground">
              {filteredItems.length} of {totalItems} {totalItems === 1 ? "item" : "items"}
            </p>
          )}

          <div className="overflow-hidden rounded-lg border bg-card">
            <Table ref={rememberTableScroll}>
              <TableHeader>
                <TableRow>
                  {!archivedOnly && <TableHead scope="col" className="w-10"><span className="sr-only">Select logins to join</span></TableHead>}
                  <TableHead scope="col">Name</TableHead>
                  {!archivedOnly && <TableHead scope="col">Status</TableHead>}
                  <TableHead scope="col">Type</TableHead>
                  <TableHead scope="col">Username</TableHead>
                  {archivedOnly && <TableHead scope="col">Archived on</TableHead>}
                  {showActions && <TableHead scope="col" className="text-right">Actions</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleRows}
                {filteredItems.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={archivedOnly ? 4 : 5}>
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
          {selected && (
            <ItemDetailsDialog item={selected.item} name={selected.name}
              type={getItemType(selected.item.type)} onClose={() => setSelected(null)} />
          )}
        </section>
      )}

      {/* Defer scanning until the first visit, then preserve the page across tab switches. */}
      {hasOpenedDuplicates && (
        <div hidden={tab !== "duplicates"}>
          <Suspense fallback={<p role="status">Scanning for duplicates…</p>}>
            <DuplicatesPage {...scan} active={tab === "duplicates"} differences={differences} />
          </Suspense>
        </div>
      )}

      {tab === "progress" && <ProgressPage />}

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
