import { useMemo, useState } from "react";

import { LoginIndicators } from "@/components/shared/LoginDetails";
import { PageControls, pageRange } from "@/components/shared/PageControls";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SearchInput } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useJsonImported } from "@/context/jsonImportedContext";
import { isActiveLogin, parseHttpUrl, type DuplicateGroup } from "@/lib/vault/findDuplicates";
import { matchesSearch } from "@/lib/vault/searchVault";
import { originalIndex } from "@/lib/vault/vaultState";

export default function EditGroupDialog({ group, onSave, onClose }: {
  group: DuplicateGroup;
  onSave: (indexes: number[]) => void;
  onClose: () => void;
}) {
  const { decryptedVault, originals } = useJsonImported();
  const [selected, setSelected] = useState(() => new Set(group.entries.map(entry => entry.index)));
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  // Show current members first and keep rows in place while the user checks and unchecks them.
  const logins = useMemo(() => {
    if (!decryptedVault) return [];
    const members = new Set(group.entries.map(entry => entry.index));
    const rows = group.entries.map(({ index, item, displayName }) => ({ index, item, displayName }));
    decryptedVault.items.forEach((item, index) => {
      if (!members.has(index) && isActiveLogin(item)) {
        rows.push({ index, item, displayName: originals.displayNames[originalIndex(decryptedVault, index)] });
      }
    });
    return rows;
  }, [decryptedVault, group, originals]);
  const matches = useMemo(() => search.trim()
    ? logins.filter(({ item, displayName }) => matchesSearch(item, search, displayName))
    : logins, [logins, search]);
  const { pages, currentPage, start, end } = pageRange(page, matches.length);
  const changed = selected.size !== group.entries.length || group.entries.some(entry => !selected.has(entry.index));
  const hideGroup = selected.size < 2;

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-3 overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit group</DialogTitle>
          <DialogDescription>
            Select the logins to compare until the next scan. Removing a login here keeps it in your vault.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput className="min-w-52 flex-1" label="Search active logins" placeholder="Search by name, username or URL…"
            value={search} onChange={value => { setSearch(value); setPage(1); }} />
          <PageControls label="Active login pages" page={currentPage} pages={pages} onChange={setPage} />
        </div>
        <div key={`${page}-${search}`} className="min-h-16 divide-y overflow-y-auto rounded-lg border">
          {matches.slice(start, end).map(({ index, item, displayName }) => {
            const uris = item.login?.uris;
            const host = parseHttpUrl(uris?.[0]?.uri)?.hostname;
            return (
              <Label key={index} className="cursor-pointer gap-3 px-3 py-2.5 leading-5 hover:bg-muted has-checked:bg-primary/5">
                <Checkbox aria-label={`Include ${displayName}`} checked={selected.has(index)}
                  onCheckedChange={checked => {
                    const next = new Set(selected);
                    if (checked) next.add(index);
                    else next.delete(index);
                    setSelected(next);
                  }} />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="flex flex-wrap items-center gap-x-2">
                    <bdi>{displayName}</bdi>
                    <LoginIndicators item={item} />
                  </span>
                  <span className="text-xs font-normal text-muted-foreground">
                    <bdi>{item.login?.username?.trim() ? item.login.username : "No username"}</bdi>
                    {!!uris?.length && <> · {host ?? "Other URL"}</>}
                    {uris && uris.length > 1 && ` +${uris.length - 1}`}
                  </span>
                </span>
              </Label>
            );
          })}
          {!matches.length && <p role="status" className="p-5 text-center text-muted-foreground">No matching active logins.</p>}
        </div>
        <DialogFooter className="flex-row flex-wrap items-center">
          <span role="status" className="mr-auto text-xs text-muted-foreground">
            {selected.size} selected{hideGroup && " · Fewer than two logins will hide this group."}
          </span>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!changed} onClick={() => onSave([...selected])}>
            {hideGroup ? "Hide group" : "Save group"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
