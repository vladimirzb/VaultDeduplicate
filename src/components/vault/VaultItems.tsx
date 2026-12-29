import { useCallback, useMemo, useRef, useState } from "react";
import { Archive, ChevronRight } from "lucide-react";

import { useJsonImported } from "@/context/jsonImportedContext";
import { isActiveLogin } from "@/lib/vault/findDuplicates";
import { parseItemDate, type DecryptedVault, type VaultItem } from "@/lib/openInBitwarden";
import { formatItemDate } from "@/lib/vault/joinDuplicates";
import { matchesSearch } from "@/lib/vault/searchVault";
import { isArchivedItem, originalIndex } from "@/lib/vault/vaultState";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SearchInput } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import ItemDetailsDialog from "./ItemDetailsDialog";
import JoinDuplicatesDialog from "@/components/join/JoinDuplicatesDialog";
import { LoginIndicators, OpenInBitwardenButton } from "@/components/shared/LoginDetails";
import { PageControls, pageRange } from "@/components/shared/PageControls";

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

type ItemTab = "all" | "archived" | null;

const emptySelection: ReadonlySet<number> = new Set();

function useJoinSelection(vault: DecryptedVault) {
  const [selection, setSelection] = useState<{ vault: DecryptedVault; indexes: Set<number> }>();
  // Removing an item shifts the indexes. Undo must also start with an empty selection.
  if (selection && selection.vault !== vault) setSelection(undefined);

  const select = useCallback((index: number, checked: boolean) => {
    setSelection(previous => {
      const indexes = new Set(previous?.indexes);
      if (checked) indexes.add(index);
      else indexes.delete(index);
      return indexes.size ? { vault, indexes } : undefined;
    });
  }, [vault]);

  return { joinIndexes: selection?.indexes ?? emptySelection, select, clear: () => setSelection(undefined) };
}

function VaultTableHeader({ archivedOnly, showActions }: { archivedOnly: boolean; showActions: boolean }) {
  return (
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
  );
}

function ItemStatus({ item }: { item: VaultItem }) {
  if (!isArchivedItem(item)) return item.deletedDate ? "In trash" : "Active";
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-1 text-xs font-medium text-primary">
      <Archive aria-hidden="true" className="size-3.5" /> Archived
    </span>
  );
}

function EmptyItems({ archivedOnly, search, clear }: {
  archivedOnly: boolean; search: string; clear: () => void;
}) {
  return (
    <TableRow>
      <TableCell colSpan={archivedOnly ? 4 : 5}>
        <div className="flex flex-col items-center gap-3 py-8">
          <p className="text-muted-foreground">
            {search.trim() ? "No matching items." : "No items found."}
          </p>
          {search.trim() && (
            <Button variant="outline" size="sm" onClick={clear}>
              Clear search
            </Button>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}

export default function VaultItems({ vault, tab }: { vault: DecryptedVault; tab: ItemTab }) {
  const { originals, currentCounts, canOpenItem } = useJsonImported();
  const { joinIndexes, select, clear } = useJoinSelection(vault);
  const [selected, setSelected] = useState<{ item: VaultItem; name: string } | null>(null);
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
    if (!container || !tab) return;
    container.scrollLeft = tableScrollLeft.current[tab];
    return () => {
      tableScrollLeft.current[tab] = container.scrollLeft;
    };
  }, [tab]);

  const filteredItems = useMemo(() => {
    if (!tab) return [];
    const rows = [];
    for (const [index, item] of vault.items.entries()) {
      if (archivedOnly && !isArchivedItem(item)) continue;
      const position = originalIndex(vault, index);
      const name = originals.displayNames[position];
      if (!matchesSearch(item, search, name)) continue;
      rows.push({ item, index, position, name, archivedAt: archivedOnly ? parseItemDate(item.archivedDate)! : "" });
    }
    if (archivedOnly) {
      rows.sort((a, b) => {
        if (a.archivedAt === b.archivedAt) return 0;
        return a.archivedAt > b.archivedAt ? -1 : 1;
      });
    }
    return rows;
  }, [tab, archivedOnly, vault, originals, search]);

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
                onCheckedChange={checked => select(index, checked)} />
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
            <ItemStatus item={item} />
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
    )), [filteredItems, start, end, archivedOnly, showActions, joinIndexes, select]);

  const totalItems = archivedOnly ? currentCounts.archived : currentCounts.total;

  if (!tab) return null;
  if (archivedOnly && !currentCounts.archived) return (
    <section className="space-y-1 rounded-xl border bg-card p-8 text-center text-sm" role="status">
      <h2 className="font-semibold">No archived items</h2>
      <p className="text-muted-foreground">Items archived before import or during a join will appear here.</p>
    </section>
  );

  return (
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
              <Button variant="ghost" size="sm" onClick={clear}>Clear selection</Button>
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
          <VaultTableHeader archivedOnly={archivedOnly} showActions={showActions} />
          <TableBody>
            {visibleRows}
            {filteredItems.length === 0 && (
              <EmptyItems archivedOnly={archivedOnly} search={search} clear={() => setSearch("")} />
            )}
          </TableBody>
        </Table>
      </div>
      {selected && (
        <ItemDetailsDialog item={selected.item} name={selected.name}
          type={getItemType(selected.item.type)} onClose={() => setSelected(null)} />
      )}
    </section>
  );
}
