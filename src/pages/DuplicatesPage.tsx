import { useLayoutEffect, useMemo, useState } from "react";
import { CircleCheck, Eye, EyeOff, ShieldAlert, TriangleAlert } from "lucide-react";

import JoinDuplicatesDialog from "@/components/dialogs/JoinDuplicatesDialog";
import { LoginIndicators, OpenInBitwardenButton } from "@/components/LoginDetails";
import RevealAllButton from "@/components/RevealAllButton";
import { useReveal } from "@/components/useReveal";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useJsonImported } from "@/context/jsonImportedContext";
import { comparisonRows, countLogins, type CellValue } from "@/lib/vault/compareLogins";
import type { DuplicateGroup } from "@/lib/vault/findDuplicates";
import { getRecentItems } from "@/lib/vault/joinDuplicates";
import { matchesSearch } from "@/lib/vault/searchVault";

const sortOptions = [
  { value: "desc", label: "Most duplicates first" },
  { value: "asc", label: "Fewest duplicates first" },
  { value: "name", label: "Name (A–Z)" },
];

const passwordLabels = {
  match: "Passwords match",
  different: "Passwords differ",
  unknown: "Password comparison unavailable",
};

function reason(group: DuplicateGroup) {
  const similar = new Set<string>();
  for (const { domain } of group.matches) {
    if (domain.type === "similar-domain") similar.add(domain.commonText);
  }
  return similar.size ? `Similar domains · ${[...similar].join(", ")}` : "Same domain";
}

type Reveal = ReturnType<typeof useReveal>;

function FieldValues({ values, name, login, reveal }: {
  values: CellValue[]; name: string; login: string; reveal: Reveal;
}) {
  return values.map(({ label, detail, id }, i) => {
    if (!id) {
      const protectedField = label !== "—" && ["TOTP", "Passkeys", "Custom fields", "Additional data"].includes(name);
      return <div key={i} className={protectedField ? "text-amber-800 dark:text-amber-300" : undefined}>{label}</div>;
    }
    const visible = reveal.visible.has(id);
    const description = `${name.toLowerCase()} for ${login}${values.length > 1 ? `, entry ${i + 1}` : ""}`;
    return (
      <div className="flex items-start gap-1" key={id}>
        <span className={name === "Custom fields" && !visible ? "whitespace-nowrap py-1" : "min-w-0 whitespace-pre-wrap py-1"}>
          {visible ? (typeof detail === "string" ? detail : JSON.stringify(detail, null, 2)) : label}
        </span>
        <Tooltip>
          {/* The default press movement would trigger a scrollbar in short cells. */}
          <TooltipTrigger
            render={<Button type="button" size="icon-sm" variant={visible ? "secondary" : "ghost"}
              className={visible ? undefined : "text-muted-foreground"} />}
            className="translate-none! focus-visible:ring-0 focus-visible:inset-ring-2 focus-visible:inset-ring-ring"
            aria-label={`${visible ? "Hide" : "Reveal"} ${description}`}
            onClick={() => reveal.toggle(id)}
          >
            {visible ? <EyeOff /> : <Eye />}
          </TooltipTrigger>
          <TooltipContent>{visible ? "Hide value" : "Reveal value"}</TooltipContent>
        </Tooltip>
      </div>
    );
  });
}

function Comparison({ group, differences, active }: {
  group: DuplicateGroup; differences: boolean; active: boolean;
}) {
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
        <JoinDuplicatesDialog group={group} />
      </div>
      <AccordionContent className="min-w-0 border-t bg-card pb-0">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 font-medium">
          <span className={`inline-flex items-center gap-2 ${group.passwordStatus === "match"
            ? "text-emerald-700 dark:text-emerald-300" : "text-amber-800 dark:text-amber-300"}`}>
            {group.passwordStatus === "match" ? <CircleCheck className="size-4" /> : <TriangleAlert className="size-4" />}
            {passwordLabels[group.passwordStatus]}
          </span>
          {differentKeys && (
            <span className="inline-flex items-center gap-2 text-amber-800 dark:text-amber-300">
              <ShieldAlert className="size-4" /> Different TOTP keys
            </span>
          )}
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
                  <LoginIndicators entry={entry} latest={latest.size < entries.length && latest.has(entry.index)}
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

function Groups({ groups, differences, active }: {
  groups: DuplicateGroup[]; differences: boolean; active: boolean;
}) {
  return (
    <Accordion multiple className="gap-3">
      {groups.map(group => (
        <AccordionItem key={group.id} value={String(group.id)}
          className="grid min-w-0 items-center overflow-hidden rounded-xl border bg-card data-open:bg-muted/60 sm:grid-cols-[minmax(0,1fr)_auto] [&>[data-slot=accordion-content]]:col-span-full"
          render={({ children, ...props }, { hidden }) => (
            <div {...props}>
              {children}
              {!hidden && <Comparison group={group} differences={differences} active={active} />}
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
              <span className="text-xs font-normal text-muted-foreground">{group.username} · {reason(group)}</span>
            </span>
          </AccordionTrigger>
        </AccordionItem>
      ))}
    </Accordion>
  );
}

export default function DuplicatesPage({ groups, active, retry, differences }: {
  groups: DuplicateGroup[] | null | undefined;
  active: boolean;
  retry: () => void;
  differences: boolean;
}) {
  const { changeCount } = useJsonImported();
  const [sort, setSort] = useState("desc");
  const [search, setSearch] = useState("");

  const visibleGroups = useMemo(() => {
    if (!groups) return [];
    const matches = groups.filter(group => group.entries.some(entry => matchesSearch(entry.item, search)));
    return matches.sort((a, b) => {
      const bySize = a.entries.length - b.entries.length;
      const order = sort === "desc" ? -bySize : sort === "asc" ? bySize : 0;
      return order || a.entries[0].item.name.localeCompare(b.entries[0].item.name);
    });
  }, [groups, search, sort]);
  if (groups === undefined) return <p role="status">Scanning for duplicates…</p>;
  if (groups === null) return (
    <div role="alert" className="flex items-center gap-3">
      Unable to scan this vault.
      <Button variant="outline" size="sm" onClick={retry}>Try again</Button>
    </div>
  );

  const count = visibleGroups.length;
  const filtered = search.trim() && count > 0 ? countLogins(visibleGroups) : null;

  return (
    <section className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <SearchInput className="min-w-48 flex-1 rounded-lg bg-card" label="Search duplicates" placeholder="Search duplicates…"
          value={search} onChange={setSearch} />
        <Select items={sortOptions} value={sort} onValueChange={value => value && setSort(value)}>
          <SelectTrigger className="w-48 bg-card" aria-label="Sort duplicate groups"><SelectValue /></SelectTrigger>
          <SelectContent>
            {sortOptions.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {filtered && (
        <p role="status" className="text-sm text-muted-foreground">
          {count} of {groups.length} {groups.length === 1 ? "group" : "groups"} · {filtered.related} logins · {filtered.protectedCount} protected
        </p>
      )}

      {count === 0 && (
        <div className="flex flex-col items-center gap-3 py-8 text-muted-foreground">
          <p role="status">{search.trim() ? "No matching duplicate groups." : "No potential duplicates found."}</p>
          {search.trim() && <Button variant="outline" size="sm" onClick={() => setSearch("")}>Clear search</Button>}
        </div>
      )}

      {/* Each join, undo or reset invalidates the current comparison and any open plan. */}
      <Groups key={changeCount} groups={visibleGroups} active={active} differences={differences} />
    </section>
  );
}
