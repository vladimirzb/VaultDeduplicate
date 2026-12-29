import { useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";

import DuplicateGroups from "@/components/duplicates/DuplicateGroups";
import EditGroupDialog from "@/components/duplicates/EditGroupDialog";
import { PageControls, pageRange } from "@/components/shared/PageControls";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SearchInput } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useJsonImported } from "@/context/jsonImportedContext";
import { countLogins } from "@/lib/vault/compareLogins";
import type { DetectionMode, DuplicateGroup } from "@/lib/vault/findDuplicates";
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
  if (!visible.length) {
    let message = "No potential duplicates found.";
    if (searching) message = "No matching duplicate groups.";
    else if (edited) message = "All detected groups are hidden.";
    return (
      <div className="flex flex-col items-center gap-3 py-8 text-muted-foreground">
        <p role="status">{message}</p>
        {searching && <Button variant="outline" size="sm" onClick={clearSearch}>Clear search</Button>}
      </div>
    );
  }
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
      if (bySize && sort === "desc") return -bySize;
      if (bySize && sort === "asc") return bySize;
      return a.entries[0].item.name.localeCompare(b.entries[0].item.name);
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
      <DuplicateGroups key={mode + changeCount} mode={mode} groups={visibleGroups.slice(start, end)} active={active}
        differences={differences} onEdit={setEditing} />
      {editing && groups?.includes(editing) && (
        <EditGroupDialog group={editing} onClose={() => setEditing(undefined)}
          onSave={indexes => {
            editGroup(editing, indexes);
            setEditing(undefined);
          }} />
      )}
    </section>
  );
}
