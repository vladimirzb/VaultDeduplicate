import { useMemo, useRef, useState } from "react";

import {
  GitCompare,
  ShieldAlert,
  Trash2,
  FilePen,
} from "lucide-react";

import { diffLines } from "diff";

import { useJsonImported } from "@/context/jsonImportedContext";
import type { DecryptedVault, VaultItem } from "@/lib/openInBitwarden";

import RevealAllButton from "@/components/RevealAllButton";
import { useReveal } from "@/components/useReveal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
  DialogClose,
} from "@/components/ui/dialog";

type LineType = "unchanged" | "removed" | "added";

type ItemState =
  | "unchanged"
  | "removed"
  | "modified"
  | "unknown";

type JsonLine = {
  number: number;
  text: string;
  type: LineType;
};

type DiffRow = {
  original: JsonLine | null;
  modified: JsonLine | null;
  different: boolean;
};

type DiffResult = {
  rows: DiffRow[];
  added: number;
  removed: number;
};

type ItemChanges = {
  removed: VaultItem[];
  modified: VaultItem[];
  unidentifiedCount: number;
  originalStates: Map<number, ItemState>;
  modifiedStates: Map<number, ItemState>;
};

const contextLineCount = 3;
const rowsPerPage = 200;
const hiddenValue = "••••••••";

const lineStyles: Record<LineType, string> = {
  unchanged: "text-foreground",
  removed: "bg-red-500/10 text-red-700 dark:text-red-300",
  added: "bg-green-500/10 text-green-700 dark:text-green-300",
};

const lineSymbols: Record<LineType, string> = {
  unchanged: " ",
  removed: "-",
  added: "+",
};

// Group item indexes by their Bitwarden IDs.
function groupIds(items: VaultItem[]): Map<string, number[]> {
  const ids = new Map<string, number[]>();

  items.forEach((item, index) => {
    if (typeof item.id !== "string" || !item.id) {
      return;
    }

    const indexes = ids.get(item.id) ?? [];

    indexes.push(index);

    ids.set(item.id, indexes);
  });

  return ids;
}

// Identify removed and modified items independently of the text diff.
function getItemChanges(
  original: DecryptedVault,
  modified: DecryptedVault
): ItemChanges {
  const removed: VaultItem[] = [];
  const modifiedItems: VaultItem[] = [];
  let unidentifiedCount = 0;

  const originalStates = new Map<number, ItemState>();
  const modifiedStates = new Map<number, ItemState>();

  const originalIds = groupIds(original.items);
  const modifiedIds = groupIds(modified.items);

  const references = new Map(
    modified.items.map((item, index) => {
      return [item, index] as const;
    })
  );

  const matches = new Map<number, number>();
  const usedIndexes = new Set<number>();

  // Match unchanged items using their original object references.
  original.items.forEach((item, index) => {
    const currentIndex = references.get(item);

    if (
      currentIndex !== undefined &&
      !usedIndexes.has(currentIndex)
    ) {
      matches.set(index, currentIndex);
      usedIndexes.add(currentIndex);
    }
  });

  // Match modified items using unique Bitwarden IDs.
  original.items.forEach((item, index) => {
    if (
      matches.has(index) ||
      typeof item.id !== "string" ||
      !item.id
    ) {
      return;
    }

    const previous = originalIds.get(item.id);
    const current = modifiedIds.get(item.id);

    if (
      previous?.length !== 1 ||
      current?.length !== 1
    ) {
      return;
    }

    const currentIndex = current[0];

    if (usedIndexes.has(currentIndex)) {
      return;
    }

    matches.set(index, currentIndex);
    usedIndexes.add(currentIndex);
  });

  const allCurrentItemsIdentified =
    usedIndexes.size === modified.items.length;

  // Classify original items.
  original.items.forEach((item, index) => {
    const currentIndex = matches.get(index);

    if (currentIndex === undefined) {
      const removedId =
        typeof item.id === "string" &&
        item.id.length > 0 &&
        !modifiedIds.has(item.id);

      if (removedId || allCurrentItemsIdentified) {
        removed.push(item);

        originalStates.set(index, "removed");
      } else {
        // Avoid incorrectly classifying ambiguous items as deleted.
        unidentifiedCount++;

        originalStates.set(index, "unknown");
      }

      return;
    }

    const currentItem = modified.items[currentIndex];

    const different =
      item !== currentItem &&
      JSON.stringify(item) !== JSON.stringify(currentItem);

    if (different) {
      modifiedItems.push(currentItem);

      originalStates.set(index, "modified");

      modifiedStates.set(
        currentIndex,
        "modified"
      );

      return;
    }

    originalStates.set(index, "unchanged");

    modifiedStates.set(
      currentIndex,
      "unchanged"
    );
  });

  return {
    removed,
    modified: modifiedItems,
    unidentifiedCount,
    originalStates,
    modifiedStates,
  };
}

function serializeComparisonVault(vault: DecryptedVault) {
  const json = JSON.stringify(vault, null, 2);
  const maskedJson = JSON.stringify(
    vault,
    (_, value: unknown) => {
      if (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
      ) {
        return hiddenValue;
      }

      return value;
    },
    2
  );

  return { json, hiddenLines: maskedJson.split("\n") };
}

// Identify the name lines of top-level vault items.
function getNameLines(
  json: string,
  states: Map<number, ItemState>
): Map<number, ItemState> {
  const names = new Map<number, ItemState>();

  let insideItems = false;
  let itemIndex = -1;

  const lines = json.split("\n");

  lines.forEach((line, index) => {
    if (line === '  "items": [') {
      insideItems = true;
      itemIndex = -1;

      return;
    }

    if (!insideItems) {
      return;
    }

    if (line === "  ]" || line === "  ],") {
      insideItems = false;

      return;
    }

    // Beginning of an item in the root items array.
    if (line === "    {") {
      itemIndex++;

      return;
    }

    // Only match direct item names, not custom field names.
    if (
      itemIndex >= 0 &&
      line.startsWith('      "name": ')
    ) {
      names.set(
        index + 1,
        states.get(itemIndex) ?? "unknown"
      );
    }
  });

  return names;
}

// Calculate differences using the actual JSON values.
function generateDiff(
  originalJson: string,
  modifiedJson: string
): DiffResult | null {
  const differences = diffLines(
    originalJson + "\n",
    modifiedJson + "\n",
    {
      timeout: 2000,
    }
  );

  if (!differences) {
    return null;
  }

  const rows: DiffRow[] = [];

  let originalNumber = 1;
  let modifiedNumber = 1;

  let added = 0;
  let removed = 0;

  let pendingOriginal: JsonLine[] = [];
  let pendingModified: JsonLine[] = [];

  // Align adjacent removed and added lines.
  function appendPendingLines() {
    const count = Math.max(
      pendingOriginal.length,
      pendingModified.length
    );

    for (let index = 0; index < count; index++) {
      rows.push({
        original: pendingOriginal[index] ?? null,
        modified: pendingModified[index] ?? null,
        different: true,
      });
    }

    pendingOriginal = [];
    pendingModified = [];
  }

  for (const difference of differences) {
    const lines = difference.value.split("\n");

    if (lines.at(-1) === "") {
      lines.pop();
    }

    if (difference.removed) {
      for (const text of lines) {
        pendingOriginal.push({
          number: originalNumber++,
          text,
          type: "removed",
        });

        removed++;
      }

      continue;
    }

    if (difference.added) {
      for (const text of lines) {
        pendingModified.push({
          number: modifiedNumber++,
          text,
          type: "added",
        });

        added++;
      }

      continue;
    }

    appendPendingLines();

    for (const text of lines) {
      rows.push({
        original: {
          number: originalNumber++,
          text,
          type: "unchanged",
        },

        modified: {
          number: modifiedNumber++,
          text,
          type: "unchanged",
        },

        different: false,
      });
    }
  }

  appendPendingLines();

  return {
    rows,
    added,
    removed,
  };
}

// Check whether a line belongs to an affected item's name.
function isAffectedName(
  line: JsonLine | null,
  names: Map<number, ItemState>
): boolean {
  if (!line) {
    return false;
  }

  const state = names.get(line.number);

  return state === "removed" || state === "modified";
}

// Keep changed lines, affected item names and surrounding context.
function getVisibleRows(
  rows: DiffRow[],
  onlyChanges: boolean,
  originalNames: Map<number, ItemState>,
  modifiedNames: Map<number, ItemState>
): (DiffRow | null)[] {
  if (!onlyChanges) {
    return rows;
  }

  const visibleIndexes = new Set<number>();

  rows.forEach((row, index) => {
    const affectedName =
      isAffectedName(
        row.original,
        originalNames
      ) ||
      isAffectedName(
        row.modified,
        modifiedNames
      );

    if (!row.different && !affectedName) {
      return;
    }

    const start = Math.max(
      0,
      index - contextLineCount
    );

    const end = Math.min(
      rows.length - 1,
      index + contextLineCount
    );

    for (let i = start; i <= end; i++) {
      visibleIndexes.add(i);
    }
  });

  const result: (DiffRow | null)[] = [];

  let hiding = false;

  rows.forEach((row, index) => {
    if (visibleIndexes.has(index)) {
      result.push(row);
      hiding = false;

      return;
    }

    if (!hiding) {
      result.push(null);
      hiding = true;
    }
  });

  return result;
}

const changedItemStyles = {
  removed: {
    title: "Removed items",
    emptyText: "No items identified as removed.",
    marker: "−",
    card: "border-red-500/30 bg-red-500/5",
    heading: "text-red-600 dark:text-red-400",
    item: "text-red-600 dark:text-red-300",
    Icon: Trash2,
  },
  modified: {
    title: "Modified items",
    emptyText: "No items identified as modified.",
    marker: "~",
    card: "border-amber-500/30 bg-amber-500/5",
    heading: "text-amber-600 dark:text-amber-400",
    item: "text-amber-600 dark:text-amber-300",
    Icon: FilePen,
  },
};

function ChangedItems({
  change,
  items,
}: {
  change: keyof typeof changedItemStyles;
  items: VaultItem[];
}) {
  const style = changedItemStyles[change];
  const { Icon } = style;

  return (
    <div className={`space-y-2 rounded-lg border ${style.card} p-3`}>
      <div className={`flex items-center gap-2 ${style.heading}`}>
        <Icon className="size-4 shrink-0" />

        <h3 className="text-sm font-semibold">
          {`${style.title} (`}{items.length})
        </h3>
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{style.emptyText}</p>
      ) : (
        <div className="max-h-32 space-y-1 overflow-y-auto">
          {items.map((item, index) => (
            <p
              key={index}
              className={`break-all text-sm font-medium ${style.item}`}
            >
              {`${style.marker} `}{item.name}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function ChangesSummary({ changes }: { changes: ItemChanges }) {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2.5">
        <ChangedItems change="removed" items={changes.removed} />
        <ChangedItems change="modified" items={changes.modified} />
      </div>

      {changes.unidentifiedCount > 0 && (
        <p className="text-xs text-muted-foreground">
          {changes.unidentifiedCount} original items
          could not be matched reliably. Check the JSON
          differences for these entries.
        </p>
      )}
    </div>
  );
}

function revealId(
  side: "original" | "modified",
  line: JsonLine | null,
  names: Map<number, ItemState>,
  hiddenLines: string[],
) {
  if (line && !names.has(line.number) && hiddenLines[line.number - 1] !== line.text) {
    return `${side}-${line.number}`;
  }
}

// Display one side of a diff row.
function JsonCell({
  line,
  hiddenLines,
  reveal,
  side,
  names,
}: {
  line: JsonLine | null;
  hiddenLines: string[];
  reveal: ReturnType<typeof useReveal>;
  side: "original" | "modified";
  names: Map<number, ItemState>;
}) {
  if (!line) {
    return (
      <td className="border-r bg-muted/20" />
    );
  }

  const nameState = names.get(line.number);

  const isItemName = nameState !== undefined;

  let style = lineStyles[line.type];

  // Give affected item names stronger visual emphasis.
  if (nameState === "removed") {
    style =
      "bg-red-500/20 font-semibold text-red-700 dark:text-red-300";
  }

  if (nameState === "modified") {
    style =
      "bg-amber-500/15 font-semibold text-amber-700 dark:text-amber-300";
  }

  const id = revealId(side, line, names, hiddenLines);
  const visible = id !== undefined && reveal.visible.has(id);
  const masked = hiddenLines[line.number - 1] ?? hiddenValue;

  return (
    <td className={`border-r align-top ${style}`}>
      <div className="flex min-w-0 items-start">

        {/* Line number */}
        <span className="w-12 shrink-0 select-none border-r px-2 py-1 text-right text-xs tabular-nums text-muted-foreground">
          {line.number}
        </span>

        {/* Change indicator */}
        <span className="w-5 shrink-0 select-none py-1 text-center">
          {nameState === "removed"
            ? "-"
            : nameState === "modified"
              ? "~"
              : lineSymbols[line.type]}
        </span>

        {/* JSON content */}
        <pre
          className={`min-w-0 flex-1 whitespace-pre-wrap break-all px-1 py-1 font-mono text-xs leading-5 ${
            isItemName ? "font-semibold" : ""
          }`}
        >
          {id ? (
            <button type="button" aria-pressed={visible}
              className="block max-w-full rounded text-left whitespace-pre-wrap break-all hover:bg-primary/10 focus-visible:outline-2"
              title={visible ? "Hide value" : "Reveal value"}
              aria-label={`${visible ? "Hide" : "Reveal"} ${side} value on line ${line.number}`}
              onClick={() => reveal.toggle(id)}>
              {visible ? line.text : masked}
            </button>
          ) : line.text}
        </pre>
      </div>
    </td>
  );
}

// Mounted only while the comparison dialog is open.
function JsonComparison({
  original,
  modified,
}: {
  original: DecryptedVault;
  modified: DecryptedVault;
}) {
  const reveal = useReveal();

  const [onlyChanges, setOnlyChanges] = useState(true);
  const [page, setPage] = useState(0);
  const region = useRef<HTMLDivElement>(null);

  function goToPage(index: number) {
    reveal.hide();
    setPage(index);
    region.current?.scrollTo(0, 0);
  }

  // Calculate item-level changes.
  const changes = useMemo(() => {
    return getItemChanges(
      original,
      modified
    );
  }, [original, modified]);

  const { json: originalJson, hiddenLines: hiddenOriginalLines } = useMemo(() => {
    return serializeComparisonVault(original);
  }, [original]);

  const { json: modifiedJson, hiddenLines: hiddenModifiedLines } = useMemo(() => {
    return serializeComparisonVault(modified);
  }, [modified]);

  // Calculate the real JSON differences.
  const result = useMemo(() => {
    return generateDiff(
      originalJson,
      modifiedJson
    );
  }, [originalJson, modifiedJson]);

  // Identify item name lines in both documents.
  const originalNames = useMemo(() => {
    return getNameLines(
      originalJson,
      changes.originalStates
    );
  }, [originalJson, changes]);

  const modifiedNames = useMemo(() => {
    return getNameLines(
      modifiedJson,
      changes.modifiedStates
    );
  }, [modifiedJson, changes]);

  const visibleRows = useMemo(() => {
    return getVisibleRows(
      result?.rows ?? [],
      onlyChanges,
      originalNames,
      modifiedNames
    );
  }, [
    result,
    onlyChanges,
    originalNames,
    modifiedNames,
  ]);

  const start = page * rowsPerPage;
  const pageCount = Math.ceil(visibleRows.length / rowsPerPage);
  const pageRows = useMemo(() => visibleRows.slice(start, start + rowsPerPage), [visibleRows, start]);

  const ids = useMemo(() => {
    const fields: string[] = [];
    for (const row of pageRows) {
      if (!row) continue;
      const left = revealId("original", row.original, originalNames, hiddenOriginalLines);
      const right = revealId("modified", row.modified, modifiedNames, hiddenModifiedLines);
      if (left) fields.push(left);
      if (right) fields.push(right);
    }
    return fields;
  }, [pageRows, originalNames, modifiedNames, hiddenOriginalLines, hiddenModifiedLines]);

  if (!result) {
    return (
      <div className="min-h-0 space-y-3 overflow-y-auto">
        <ChangesSummary changes={changes} />

        <div
          role="alert"
          className="rounded-md border p-4 text-sm text-muted-foreground"
        >
          The JSON comparison exceeded its processing
          limit. The vault has not been modified.
        </div>
      </div>
    );
  }

  const hasDifferences =
    result.added > 0 ||
    result.removed > 0;

  return (
    <div className="json-comparison flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 text-xs font-medium tabular-nums">
          <span className="text-emerald-700 dark:text-emerald-300">+{result.added} lines</span>
          <span className="text-destructive">−{result.removed} lines</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <Checkbox checked={onlyChanges} onCheckedChange={checked => {
              goToPage(0);
              setOnlyChanges(checked === true);
            }} />
            Only changes
          </label>
          {hasDifferences && <RevealAllButton ids={ids} reveal={reveal} paged={pageCount > 1} />}
        </div>
      </div>

      <div className="flex shrink-0 items-start gap-2 text-xs text-muted-foreground">
        <ShieldAlert className="size-4 shrink-0 text-amber-700 dark:text-amber-300" />
        <p>
          {reveal.active
            ? "Sensitive values are visible. Select a value to hide it or press Escape to hide all."
            : "Item names are visible. Select a masked line to reveal its value."}
        </p>
      </div>

      {pageCount > 1 && (
        <nav aria-label="JSON comparison pages" className="flex shrink-0 items-center justify-center gap-3">
          <Button size="sm" variant="outline" disabled={page === 0} onClick={() => goToPage(page - 1)}>
            Previous page
          </Button>
          <span role="status" className="text-sm tabular-nums">Page {page + 1} of {pageCount}</span>
          <Button size="sm" variant="outline" disabled={page + 1 === pageCount} onClick={() => goToPage(page + 1)}>
            Next page
          </Button>
        </nav>
      )}

      {/* Scrolling the summary and diff together keeps the table accessible on short displays. */}
      <div className="min-h-0 flex-1 overflow-auto rounded-lg border" tabIndex={0}
        ref={region} role="region" aria-label="JSON comparison">
        <div className="p-2.5">
          <ChangesSummary changes={changes} />
        </div>
        {!hasDifferences ? (
          <p className="p-5 text-center text-muted-foreground">Both JSON documents are identical.</p>
        ) : (
          <table className="w-full table-fixed border-collapse">
            <thead className="sticky top-0 z-10">
              <tr>
                <th className="w-1/2 border-y border-r bg-muted px-3 py-2 text-left">
                  <p className="font-medium">
                    Original JSON
                  </p>

                  <p className="text-xs font-normal text-muted-foreground">
                    {original.items.length} items
                  </p>
                </th>

                <th className="w-1/2 border-y bg-muted px-3 py-2 text-left">
                  <p className="font-medium">
                    Modified JSON
                  </p>

                  <p className="text-xs font-normal text-muted-foreground">
                    {modified.items.length} items
                  </p>
                </th>
              </tr>
            </thead>

            <tbody>
              {pageRows.map((row, index) => {
                if (!row) {
                  return (
                    <tr key={`separator-${start + index}`}>
                      <td
                        colSpan={2}
                        className="border-y bg-muted/30 px-3 py-2 text-center text-xs text-muted-foreground"
                      >
                        ··· Unchanged lines hidden ···
                      </td>
                    </tr>
                  );
                }

                return (
                  <tr
                    key={`line-${start + index}`}
                    className="border-b border-border/30"
                  >
                    <JsonCell
                      line={row.original}
                      hiddenLines={hiddenOriginalLines}
                      side="original" reveal={reveal}
                      names={originalNames}
                    />

                    <JsonCell
                      line={row.modified}
                      hiddenLines={hiddenModifiedLines}
                      side="modified" reveal={reveal}
                      names={modifiedNames}
                    />
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export default function CompareJsonDialog() {
  const {
    originalVault,
    decryptedVault,
    hasChanges,
    changeCount,
    removedItemCount,
  } = useJsonImported();

  const [open, setOpen] =
    useState(false);

  const canCompare =
    originalVault !== null &&
    decryptedVault !== null &&
    hasChanges;

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
    >
      <DialogTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            disabled={!canCompare}
          />
        }
      >
        <GitCompare className="size-4" />

        Compare JSON
      </DialogTrigger>

      <DialogContent className="json-dialog flex h-[94dvh] w-[97vw] max-w-[97vw] flex-col overflow-hidden sm:max-w-[97vw]">
        <DialogHeader className="shrink-0 gap-1 pr-7">
          <DialogTitle>Compare JSON</DialogTitle>
          <DialogDescription className="text-xs">
            {changeCount} local {changeCount === 1 ? "change" : "changes"} · {removedItemCount} {removedItemCount === 1 ? "item" : "items"} removed
          </DialogDescription>
        </DialogHeader>

        {open &&
          originalVault &&
          decryptedVault && (
            <JsonComparison
              original={originalVault}
              modified={decryptedVault}
            />
          )}

        <DialogFooter>
          <p className="mr-auto self-center text-xs text-muted-foreground">
            Read-only comparison. No files are modified.
          </p>

          <DialogClose
            render={<Button variant="outline" />}
          >
            Close
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
