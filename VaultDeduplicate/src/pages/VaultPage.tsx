import { useMemo, useState } from "react";

import {
  Undo2,
  RotateCcw,
  Info,
} from "lucide-react";

import { useJsonImported } from "@/context/jsonImportedContext";

import { matchesSearch } from "@/lib/vault/searchVault";

import DuplicatesPage from "@/pages/DuplicatesPage";


import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/input";

import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
} from "@/components/ui/card";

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
import { OpenInBitwardenButton } from "@/components/dialogs/JoinDuplicatesDialog";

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

  // Working vault statistics.
  const originalTotal =
    originalVault?.items.length ?? 0;

  const totalItems =
    decryptedVault?.items.length ?? 0;

  const reductionPercentage =
    originalTotal > 0
      ? (removedItemCount / originalTotal) * 100
      : 0;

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
    if (hasChanges) {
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
      resetVault();
      goBack();
    }
  }

  if (!decryptedVault) {
    return null;
  }

  return (
    <main className="mx-auto w-full min-w-0 max-w-7xl space-y-4 p-6">

      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">
          Bitwarden Vault
        </h1>

        <Button
          variant="outline"
          onClick={goBackToHome}
        >
          Back
        </Button>
      </header>

      {/* Working vault statistics */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">

        {/* Original items */}
        <Card className="gap-2">
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Original items
            </CardTitle>
          </CardHeader>

          <CardContent>
            <span className="text-3xl font-semibold tabular-nums">
              {originalTotal}
            </span>
          </CardContent>
        </Card>

        {/* Current items */}
        <Card className="gap-2">
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Current items
            </CardTitle>
          </CardHeader>

          <CardContent>
            <span className="text-3xl font-semibold tabular-nums">
              {totalItems}
            </span>
          </CardContent>
        </Card>

        {/* Removed items */}
        <Card className="gap-2">
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Removed items
            </CardTitle>
          </CardHeader>

          <CardContent>
            <div className="text-3xl font-semibold tabular-nums text-green-600 dark:text-green-400">
              {removedItemCount}
            </div>

            <p className="mt-1 text-xs text-muted-foreground">
              {reductionPercentage.toFixed(1)}% reduction
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Working vault controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">

        {/* Modification status */}
        <div className="flex items-center gap-2">
          <span
            className={`size-2 shrink-0 rounded-full ${
              hasChanges
                ? "bg-amber-500"
                : "bg-green-500"
            }`}
          />

          <div className="space-y-0.5">
            <p className="text-sm font-medium">
              {hasChanges
                ? "Modified vault"
                : "Original vault"}
            </p>

            <p className="text-xs text-muted-foreground">
              {changeCount} local{" "}
              {changeCount === 1
                ? "change"
                : "changes"}
            </p>
          </div>
        </div>

        {/* Vault actions */}
        <div className="flex flex-wrap items-center gap-2">

          {/* Compare original and modified JSON */}
          <CompareJsonDialog />

          {/* Undo the last automatic join */}
          <Button
            variant="outline"
            size="sm"
            disabled={!canUndo}
            onClick={undoChange}
          >
            <Undo2 className="size-4" />
            Undo
          </Button>

          {/* Restore the original vault */}
          <Button
            variant="outline"
            size="sm"
            disabled={!hasChanges}
            onClick={requestReset}
          >
            <RotateCcw className="size-4" />
            Reset changes
          </Button>

          {/* Export the current encrypted vault */}
          <ExportVaultDialog />
        </div>
      </div>

      {isDemo && (
        <p className="text-sm text-muted-foreground">
          Synthetic demo vault. Opening items in Bitwarden is disabled for this session.
        </p>
      )}

      {/* Local changes notice */}
      {(hasChanges || hasUnexportedChanges) && (
        <div className="flex items-start gap-3 rounded-lg border border-blue-500/30 bg-blue-500/5 p-3">
          <Info className="mt-0.5 size-4 shrink-0 text-blue-500" />

          <div className="space-y-1">
            <p className="text-sm font-medium text-blue-600 dark:text-blue-400">
              Local modifications
            </p>

            <p className="text-xs text-muted-foreground">
              Changes only affect the working vault.
              Your original JSON and online Bitwarden
              vault remain unchanged.
            </p>

            <p className="text-xs text-muted-foreground">
              {hasUnexportedChanges
                ? "Export the current working vault to save its unexported changes."
                : "The current working snapshot has been exported."}
            </p>
          </div>
        </div>
      )}

      {/* Navigation */}
      <div className="flex items-center gap-2 border-b pb-3">
        <Button
          variant={
            tab === "all"
              ? "secondary"
              : "ghost"
          }
          aria-pressed={tab === "all"}
          onClick={showAll}
        >
          All items ({totalItems})
        </Button>

        <Button
          variant={
            tab === "duplicates"
              ? "secondary"
              : "ghost"
          }
          aria-pressed={tab === "duplicates"}
          onClick={showDuplicates}
        >
          Duplicates
        </Button>
      </div>

      {/* All items page */}
      <div hidden={tab !== "all"}>
        <section className="min-w-0 space-y-4">

          {/* Search */}
          <SearchInput
            className="w-full"
            label="Search vault"
            placeholder="Search vault..."
            value={search}
            onChange={setSearch}
          />

          {/* Results counter */}
          <p className="text-sm font-medium text-muted-foreground">
            {search.trim()
              ? `${filteredItems.length} of ${totalItems} items`
              : `${totalItems} items`}
          </p>

          {/* Working vault items */}
          <div className="overflow-hidden rounded-lg border">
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

                  <TableHead className="text-right">
                    Actions
                  </TableHead>
                </TableRow>
              </TableHeader>

              <TableBody>
                {filteredItems.map(({ item, index }) => {
                  return (
                    <TableRow key={item.id || index}>
                      <TableCell className="font-medium">
                        {item.name}
                      </TableCell>

                      <TableCell className="text-muted-foreground">
                        {getItemType(item.type)}
                      </TableCell>

                      <TableCell className="text-muted-foreground">
                        {item.login?.username || "—"}
                      </TableCell>

                      <TableCell className="text-right">
                        <OpenInBitwardenButton itemId={item.id} />
                      </TableCell>
                    </TableRow>
                  );
                })}

                {/* Empty search results */}
                {filteredItems.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4}>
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
          <DuplicatesPage />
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
                : "Returning to the home page will discard all local modifications."}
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
                : "Discard and go back"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
