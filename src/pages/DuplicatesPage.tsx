import { useId, useLayoutEffect, useMemo, useState } from "react";
import { ChevronDown, CircleCheck, Pencil, RotateCcw, ShieldAlert, TriangleAlert } from "lucide-react";

import FieldValues from "@/components/FieldValues";
import EditGroupDialog from "@/components/dialogs/EditGroupDialog";
import JoinDuplicatesDialog from "@/components/dialogs/JoinDuplicatesDialog";
import { LoginIndicators, OpenInBitwardenButton } from "@/components/LoginDetails";
import { PageControls, pageRange } from "@/components/PageControls";
import RevealAllButton from "@/components/RevealAllButton";
import { useReveal } from "@/components/useReveal";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SearchInput } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useJsonImported } from "@/context/jsonImportedContext";
import { comparisonRows, countLogins } from "@/lib/vault/compareLogins";
import type { DetectionMode, DuplicateGroup } from "@/lib/vault/findDuplicates";
import { getRecentItems } from "@/lib/vault/joinDuplicates";
import { matchesSearch } from "@/lib/vault/searchVault";

const sortOptions = [
  { value: "desc", label: "Most duplicates first" },
  { value: "asc", label: "Fewest duplicates first" },
  { value: "name", label: "Name (A–Z)" },
];

const detectionOptions = [
  { value: "strict", label: "Strict", description: "Same username and exact hostname" },
  { value: "balanced", label: "Balanced", description: "Same username and base domain" },
  { value: "broad", label: "Broad", description: "Same username and same or similar domains" },
] satisfies { value: DetectionMode; label: string; description: string }[];

const passwordLabels = {
  match: "Passwords match",
  different: "Passwords differ",
  unknown: "Password comparison unavailable",
};

function reason(group: DuplicateGroup, mode: DetectionMode) {
  if (group.selected) return "Edited group";
  if (mode === "strict") return group.sharesDomain ? "Same hostname" : "Connected by hostname matches";
  if (group.sharesDomain) return "Same domain";
  return group.matches.some(link => link.domain.type === "similar-domain")
    ? "Similar domains" : "Connected by domain matches";
}

function MatchLinks({ group, mode }: { group: DuplicateGroup; mode: DetectionMode }) {
  const names = new Map(group.entries.map(entry => [entry.index, entry.displayName]));
  return (
    <div className="space-y-2 px-4 pb-3 text-[13px] [overflow-wrap:anywhere]">
      <p className="text-muted-foreground">
        All logins share the same username.
        {!group.sharesDomain && group.entries.length > 2 && " Logins can be linked through another login without matching directly."}
      </p>
      <ul className="max-h-52 divide-y overflow-y-auto rounded-lg border bg-muted/30">
        {group.matches.map(({ a, b, domain }) => (
          <li key={`${a}-${b}`} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3 py-2">
            <span><bdi>{names.get(a)}</bdi> ↔ <bdi>{names.get(b)}</bdi></span>
            {domain.type === "same-domain" ? (
              <span className="text-muted-foreground">
                {mode === "strict" ? "Hostname" : "Base domain"} · <bdi>{domain.site}</bdi>
              </span>
            ) : (
              <span className="text-amber-800 dark:text-amber-300">Shared text · “<bdi>{domain.commonText}</bdi>”</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

type Reveal = ReturnType<typeof useReveal>;

function Comparison({ group, mode, differences, active, onEdit }: {
  group: DuplicateGroup; mode: DetectionMode; differences: boolean; active: boolean; onEdit: () => void;
}) {
  const [showLinks, setShowLinks] = useState(false);
  const linksId = useId();
  const reveal = useReveal();
  const { hide } = reveal;
  useLayoutEffect(() => { hide(); }, [active, differences, group, hide]);

  const columns = useMemo(() => comparisonRows(group, differences), [group, differences]);
  const ids = useMemo(() => {
    const fields: string[] = [];
    for (const column of columns) {
      for (const { id } of column.cells.flat()) {
        if (id) fields.push(id);
      }
    }
    return fields;
  }, [columns]);
  const differentKeys = useMemo(() => new Set(group.entries
    .filter(entry => entry.totpStatus === "configured")
    .map(entry => entry.item.login?.totp)).size > 1, [group]);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 px-4 pb-3 sm:pb-0">
        <RevealAllButton ids={ids} reveal={reveal} />
        <Button size="sm" variant="outline" aria-haspopup="dialog" onClick={() => { hide(); onEdit(); }}>
          <Pencil /> Edit group
        </Button>
        <JoinDuplicatesDialog group={group} />
      </div>
      <AccordionContent className="min-w-0 border-t bg-card pb-0">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 font-medium">
          <span className={`inline-flex items-center gap-2 ${group.passwordStatus === "match"
            ? "text-emerald-700 dark:text-emerald-300" : "text-amber-800 dark:text-amber-300"}`}>
            {group.passwordStatus === "match" ? <CircleCheck className="size-4" /> : <TriangleAlert className="size-4" />}
            {passwordLabels[group.passwordStatus]}
          </span>
          {group.matches.length > 0 && (
            <Button variant="link" size="sm" className="-my-1 px-0" aria-controls={linksId}
              aria-expanded={showLinks} onClick={() => setShowLinks(!showLinks)}>
              Why grouped? <ChevronDown className={showLinks ? "rotate-180" : undefined} />
            </Button>
          )}
          {differentKeys && (
            <span className="ml-auto inline-flex items-center gap-2 text-amber-800 dark:text-amber-300">
              <ShieldAlert className="size-4" /> Different TOTP keys
            </span>
          )}
        </div>
        <div id={linksId}>
          {showLinks && group.matches.length > 0 && <MatchLinks group={group} mode={mode} />}
        </div>
        <ComparisonTable group={group} columns={columns} reveal={reveal} />
      </AccordionContent>
    </>
  );
}

function ComparisonTable({ group, columns, reveal }: {
  group: DuplicateGroup; columns: ReturnType<typeof comparisonRows>; reveal: Reveal;
}) {
  const latest = useMemo(() => getRecentItems(group), [group]);
  const entries = group.entries;
  const showTotp = !columns.some(field => field.name === "TOTP");
  const showPasskey = !columns.some(field => field.name === "Passkeys");
  return (
    <div className="comparison-scroll" role="region" aria-label="Login comparison" tabIndex={0}>
      <table className="comparison">
        <thead>
          <tr>
            <th scope="col">Login</th>
            {columns.map(field => (
              <th scope="col" key={field.name} data-different={field.different}>
                {field.name}
                {field.different && <span className="sr-only"> differs</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {entries.map((entry, i) => (
            <tr key={entry.index}>
              <th scope="row">
                <div className="flex flex-col items-start gap-1">
                  {entry.displayName}
                  <LoginIndicators item={entry.item} latest={latest.size < entries.length && latest.has(entry.index)}
                    showTotp={showTotp} showPasskey={showPasskey} />
                  <OpenInBitwardenButton itemId={entry.item.id} />
                </div>
              </th>
              {columns.map(field => (
                <td key={field.name}>
                  <div className="max-h-40 overflow-auto">
                    <FieldValues values={field.cells[i]} name={field.name} login={entry.displayName} reveal={reveal} />
                  </div>
                </td>
              ))}
            </tr>
          ))}
          {!columns.length && <tr><td>All compared fields match.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function Groups({ groups, mode, differences, active, onEdit }: {
  groups: DuplicateGroup[]; mode: DetectionMode; differences: boolean; active: boolean; onEdit: (group: DuplicateGroup) => void;
}) {
  return (
    <Accordion multiple className="gap-3">
      {groups.map(group => (
        <AccordionItem key={group.id} value={String(group.id)}
          className="grid min-w-0 items-center overflow-hidden rounded-xl border bg-card data-open:bg-muted/60 sm:grid-cols-[minmax(0,1fr)_auto] [&>[data-slot=accordion-content]]:col-span-full"
          render={({ children, ...props }, { hidden }) => (
            <div {...props}>
              {children}
              {!hidden && <Comparison group={group} mode={mode} differences={differences} active={active} onEdit={() => onEdit(group)} />}
            </div>
          )}>
          <AccordionTrigger className="min-w-0 items-center gap-3 px-4 py-3 hover:bg-muted/40 hover:no-underline">
            <span className="flex min-w-0 flex-1 flex-col gap-1 [overflow-wrap:anywhere]">
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-semibold">{group.entries[0].displayName}</span>
                <span className="font-normal text-muted-foreground">
                  {group.entries.length} logins
                  {group.protectedCount > 0 && ` · ${group.protectedCount} protected`}
                </span>
              </span>
              <span className="text-xs font-normal text-muted-foreground">
                {group.username ? <bdi>{group.username}</bdi> : "No shared username"} · {reason(group, mode)}
              </span>
            </span>
          </AccordionTrigger>
        </AccordionItem>
      ))}
    </Accordion>
  );
}

function ScanStatus({ groups, visible, search, retry, edited, clearSearch }: {
  groups: DuplicateGroup[] | null | undefined;
  visible: DuplicateGroup[];
  search: string;
  retry: () => void;
  edited: boolean;
  clearSearch: () => void;
}) {
  if (groups === undefined) return <p role="status">Scanning for duplicates…</p>;
  if (groups === null) return (
    <div role="alert" className="flex items-center gap-3">
      Unable to scan this vault.
      <Button variant="outline" size="sm" onClick={retry}>Try again</Button>
    </div>
  );
  const searching = search.trim().length > 0;
  if (!visible.length) return (
    <div className="flex flex-col items-center gap-3 py-8 text-muted-foreground">
      <p role="status">{searching ? "No matching duplicate groups."
        : edited ? "All detected groups are hidden." : "No potential duplicates found."}</p>
      {searching && <Button variant="outline" size="sm" onClick={clearSearch}>Clear search</Button>}
    </div>
  );
  if (!searching) return null;
  const { related, protectedCount } = countLogins(visible);
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {visible.length} of {groups.length} {groups.length === 1 ? "group" : "groups"} · {related} logins · {protectedCount} protected
    </p>
  );
}

export default function DuplicatesPage({ groups, mode, changeMode, active, retry, differences, editGroup, restoreGroups }: {
  groups: DuplicateGroup[] | null | undefined;
  mode: DetectionMode;
  changeMode: (mode: DetectionMode) => void;
  active: boolean;
  retry: () => void;
  differences: boolean;
  editGroup: (group: DuplicateGroup, indexes: number[]) => void;
  restoreGroups?: () => void;
}) {
  const { changeCount } = useJsonImported();
  const [editing, setEditing] = useState<DuplicateGroup>();
  const [pendingMode, setPendingMode] = useState<DetectionMode>();
  const [{ sort, search, page }, setView] = useState({ sort: "desc", search: "", page: 1 });
  const setSearch = (search: string) => setView({ sort, search, page: 1 });

  function switchMode(next: DetectionMode) {
    setPendingMode(undefined);
    setView({ sort, search, page: 1 });
    changeMode(next);
  }

  const visibleGroups = useMemo(() => {
    if (!groups) return [];
    const matches = groups.filter(group => group.entries.some(entry => matchesSearch(entry.item, search, entry.displayName)));
    return matches.sort((a, b) => {
      const bySize = a.entries.length - b.entries.length;
      const order = sort === "desc" ? -bySize : sort === "asc" ? bySize : 0;
      return order || a.entries[0].item.name.localeCompare(b.entries[0].item.name);
    });
  }, [groups, search, sort]);
  const count = visibleGroups.length;
  const { pages, currentPage, start, end } = pageRange(page, count);

  return (
    <section className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <SearchInput className="min-w-48 flex-1 rounded-lg bg-card" label="Search duplicates" placeholder="Search duplicates…"
          value={search} onChange={setSearch} />
        <Select items={detectionOptions} value={mode} onValueChange={value => {
          if (!value || value === mode) return;
          if (restoreGroups) setPendingMode(value);
          else switchMode(value);
        }}>
          <SelectTrigger className="w-48 bg-card" aria-label="Detection mode">
            <span className="text-muted-foreground">Detection</span><SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} className="w-80 max-w-[calc(100vw-2rem)]">
            {detectionOptions.map(({ value, label, description }) => (
              <SelectItem key={value} value={value} className="py-2 pl-3">
                <span className="grid gap-0.5 whitespace-normal">
                  <span className="font-medium">
                    {label}
                    {value === "balanced" && <span className="ml-2 text-xs text-emerald-700 dark:text-emerald-300">Recommended</span>}
                  </span>
                  <span className="text-xs text-muted-foreground">{description}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select items={sortOptions} value={sort} onValueChange={value => value && setView({ sort: value, search, page: 1 })}>
          <SelectTrigger className="w-48 bg-card" aria-label="Sort duplicate groups"><SelectValue /></SelectTrigger>
          <SelectContent>
            {sortOptions.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
          </SelectContent>
        </Select>
        <PageControls label="Duplicate group pages" page={currentPage} pages={pages}
          onChange={page => setView({ sort, search, page })} />
        {restoreGroups && (
          <Button variant="outline" size="sm" onClick={restoreGroups}><RotateCcw /> Restore detected groups</Button>
        )}
      </div>

      {pendingMode && (
        <Dialog open onOpenChange={open => { if (!open) setPendingMode(undefined); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Switch detection mode?</DialogTitle>
              <DialogDescription>
                Switching to {detectionOptions.find(option => option.value === pendingMode)?.label} will clear your group edits
                and hidden groups. Your vault and applied joins stay unchanged.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
              <Button onClick={() => switchMode(pendingMode)}>Switch mode</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      <ScanStatus groups={groups} visible={visibleGroups} search={search} retry={retry}
        edited={!!restoreGroups} clearSearch={() => setSearch("")} />

      {/* Each join, undo or reset invalidates the current comparison and any open plan. */}
      <Groups key={mode + changeCount} mode={mode} groups={visibleGroups.slice(start, end)} active={active}
        differences={differences} onEdit={setEditing} />
      {editing && groups?.includes(editing) && (
        <EditGroupDialog group={editing} onClose={() => setEditing(undefined)}
          onSave={indexes => { editGroup(editing, indexes); setEditing(undefined); }} />
      )}
    </section>
  );
}
