import { useMemo, useRef, useState } from "react";

import {
  Archive,
  Braces,
  GitCompare,
  ShieldAlert,
  Trash2,
  FilePen,
} from "lucide-react";

import { useJsonImported } from "@/context/jsonImportedContext";
import type { DecryptedVault } from "@/lib/openInBitwarden";
import { buildJsonView, type ItemChanges, type JsonLine } from "@/lib/vault/jsonView";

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

type LineType = JsonLine["type"];
type JsonSide = "original" | "modified" | "vault";

const rowsPerPage = 200;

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

const changedItemStyles = {
  removed: {
    title: "Removed items",
    marker: "−",
    card: "border-red-500/30 bg-red-500/5",
    heading: "text-red-600 dark:text-red-400",
    item: "text-red-600 dark:text-red-300",
    Icon: Trash2,
  },
  modified: {
    title: "Modified items",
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
  items: ItemChanges[keyof ItemChanges];
}) {
  if (!items.length) return null;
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

      <div className="max-h-32 space-y-1 overflow-y-auto">
        {items.map(({ name, archived }, index) => (
          <p key={index} className={`flex items-start gap-2 text-sm font-medium ${style.item}`}>
            <span className="min-w-0 flex-1 break-all">{style.marker} <bdi>{name}</bdi></span>
            {archived ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 text-xs leading-5 text-primary">
                <Archive aria-hidden="true" className="size-3.5" /> Archived
              </span>
            ) : archived === false && <span className="text-xs leading-5 text-muted-foreground">Active</span>}
          </p>
        ))}
      </div>
    </div>
  );
}

function ChangesSummary({ changes }: { changes: ItemChanges }) {
  return (
    <div className="grid gap-2.5 sm:auto-cols-fr sm:grid-flow-col">
      <ChangedItems change="removed" items={changes.removed} />
      <ChangedItems change="modified" items={changes.modified} />
    </div>
  );
}

function revealId(side: JsonSide, line: JsonLine | null) {
  if (line?.masked !== undefined) return `${side}-${line.number}`;
}

function JsonCell({ line, reveal, side }: {
  line: JsonLine | null;
  reveal: ReturnType<typeof useReveal>;
  side: JsonSide;
}) {
  if (!line) return <td className="border-r bg-muted/20" />;

  const { nameState } = line;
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

  const id = revealId(side, line);
  const visible = id !== undefined && reveal.visible.has(id);

  return (
    <td className={`align-top not-last:border-r ${style}`}>
      <div className="flex min-w-0 items-start">

        {/* Line number */}
        <span className="w-12 shrink-0 select-none border-r px-2 py-1 text-right text-xs tabular-nums text-muted-foreground">
          {line.number}
        </span>

        {side !== "vault" && <span className="w-5 shrink-0 select-none py-1 text-center">
          {nameState === "removed"
            ? "-"
            : nameState === "modified"
              ? "~"
              : lineSymbols[line.type]}
        </span>}

        {/* JSON content */}
        <pre
          className={`min-w-0 flex-1 whitespace-pre-wrap break-all px-1 py-1 font-mono text-xs leading-5 ${
            nameState ? "font-semibold" : ""
          }`}
        >
          {id ? (
            <button type="button" aria-pressed={visible}
              className="block max-w-full rounded text-left whitespace-pre-wrap break-all hover:bg-primary/10 focus-visible:outline-2"
              title={visible ? "Hide value" : "Reveal value"}
              aria-label={`${visible ? "Hide" : "Reveal"} ${side} value on line ${line.number}`}
              onClick={() => reveal.toggle(id)}>
              {visible ? line.text : line.masked}
            </button>
          ) : line.text}
        </pre>
      </div>
    </td>
  );
}

// Serialize the vault only while the dialog is open.
function JsonViewer({
  original,
  modified,
}: {
  original: DecryptedVault | null;
  modified: DecryptedVault;
}) {
  const { originals } = useJsonImported();
  const reveal = useReveal();

  const [onlyChanges, setOnlyChanges] = useState(true);
  const [page, setPage] = useState(0);
  const region = useRef<HTMLDivElement>(null);

  function goToPage(index: number) {
    reveal.hide();
    setPage(index);
    region.current?.scrollTo(0, 0);
  }

  const view = useMemo(() => buildJsonView(original, modified, originals.displayNames), [original, modified, originals]);
  const side = original ? "modified" : "vault";
  const label = original ? "JSON comparison" : "Vault JSON";
  const start = page * rowsPerPage;
  const pageCount = Math.ceil((original && onlyChanges ? view.visibleLength : view.length) / rowsPerPage);
  const pageRows = useMemo(() => view.page(onlyChanges, start, rowsPerPage), [view, onlyChanges, start]);

  const ids = useMemo(() => {
    const fields: string[] = [];
    for (const row of pageRows) {
      if (!row) continue;
      const left = revealId("original", row.original);
      const right = revealId(side, row.modified);
      if (left) fields.push(left);
      if (right) fields.push(right);
    }
    return fields;
  }, [pageRows, side]);

  if (view.timedOut) {
    return (
      <div className="min-h-0 space-y-3 overflow-y-auto">
        <ChangesSummary changes={view.changes} />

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

  const identical = original && view.added === 0 && view.removed === 0;
  const visibilityNotice = (
    <div className="flex items-start gap-2 text-xs text-muted-foreground">
      <ShieldAlert className="size-4 shrink-0 text-amber-700 dark:text-amber-300" />
      <p>
        {reveal.active
          ? "Sensitive values are visible. Select a value to hide it or press Escape to hide all."
          : "Item names are visible. Select a masked line to reveal its value."}
      </p>
    </div>
  );

  return (
    <div className="json-comparison flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        {original ? (
          <div className="flex items-center gap-3 text-xs font-medium tabular-nums">
            <span className="text-emerald-700 dark:text-emerald-300">+{view.added} lines</span>
            <span className="text-destructive">−{view.removed} lines</span>
          </div>
        ) : visibilityNotice}
        <div className="flex flex-wrap items-center gap-3">
          {original && (
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox checked={onlyChanges} onCheckedChange={checked => {
                goToPage(0);
                setOnlyChanges(checked === true);
              }} />
              Only changes
            </label>
          )}
          {!identical && <RevealAllButton ids={ids} reveal={reveal} paged={pageCount > 1} />}
        </div>
      </div>
      {original && visibilityNotice}

      {pageCount > 1 && (
        <nav aria-label={`${label} pages`} className="flex shrink-0 items-center justify-center gap-3">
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
        ref={region} role="region" aria-label={label}>
        {original && <div className="p-2.5">
          <ChangesSummary changes={view.changes} />
        </div>}
        {identical ? (
          <p className="p-5 text-center text-muted-foreground">Both JSON documents are identical.</p>
        ) : (
          <table className="w-full table-fixed border-collapse">
            {original && <thead className="sticky top-0 z-10">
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
            </thead>}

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
                    {original && <JsonCell line={row.original} side="original" reveal={reveal} />}
                    <JsonCell line={row.modified} side={side} reveal={reveal} />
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

export default function VaultJsonDialog({ compare = false }: { compare?: boolean }) {
  const {
    originalVault,
    decryptedVault,
    changeCount,
    newlyArchivedCount,
    removedItemCount,
  } = useJsonImported();

  const [open, setOpen] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  if (!decryptedVault || !originalVault) return null;
  const Icon = compare ? GitCompare : Braces;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        <Icon className="size-4" />
        {compare ? "Compare JSON" : "View JSON"}
      </DialogTrigger>

      <DialogContent initialFocus={title} className="json-dialog flex h-[94dvh] w-[97vw] max-w-[97vw] flex-col overflow-hidden sm:max-w-[97vw]">
        <DialogHeader className="shrink-0 gap-1 pr-7">
          <DialogTitle ref={title} tabIndex={-1} className="outline-none">
            {compare ? "Compare JSON" : "Vault JSON"}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {compare ? <>
              {changeCount} local {changeCount === 1 ? "change" : "changes"}
              {newlyArchivedCount > 0 && ` · ${newlyArchivedCount} archived`} · {removedItemCount} {removedItemCount === 1 ? "item" : "items"} removed
            </> : <>Working copy · {decryptedVault.items.length} {decryptedVault.items.length === 1 ? "item" : "items"}</>}
          </DialogDescription>
        </DialogHeader>

        {open && <JsonViewer original={compare ? originalVault : null} modified={decryptedVault} />}

        <DialogFooter>
          <p className="mr-auto self-center text-xs text-muted-foreground">
            Read-only. No files are modified.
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
