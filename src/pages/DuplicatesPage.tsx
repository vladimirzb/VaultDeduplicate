import { useLayoutEffect, useMemo, useState } from "react";
import { CircleCheck, Eye, EyeOff, ShieldCheck, TriangleAlert } from "lucide-react";

import JoinDuplicatesDialog from "@/components/dialogs/JoinDuplicatesDialog";
import { LoginIndicators, OpenInBitwardenButton } from "@/components/LoginDetails";
import RevealAllButton from "@/components/RevealAllButton";
import { useReveal } from "@/components/useReveal";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SearchInput } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useJsonImported } from "@/context/jsonImportedContext";
import { isValidId } from "@/lib/openInBitwarden";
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
  const similar = group.matches.filter(match => match.domain.type === "similar-domain");
  if (!similar.length) return "Same domain";
  return `Similar domains · ${[...new Set(similar.map(match => match.domain.commonText))].join(", ")}`;
}

type Reveal = ReturnType<typeof useReveal>;

function FieldValues({ values, name, login, reveal }: {
  values: CellValue[]; name: string; login: string; reveal: Reveal;
}) {
  return values.map(({ label, detail, id }, i) => {
    if (!id) return <span key={i}>{label}</span>;
    const visible = reveal.visible.has(id);
    const description = `${name.toLowerCase()} for ${login}${values.length > 1 ? `, entry ${i + 1}` : ""}`;
    return (
      <div className="flex items-start justify-between gap-2" key={id}>
        <span className="min-w-0 whitespace-pre-wrap py-1 [overflow-wrap:anywhere]">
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

  const rows = useMemo(() => comparisonRows(group, differences), [group, differences]);
  const ids = useMemo(() => {
    const fields: string[] = [];
    for (const row of rows) {
      for (const { id } of row.cells.flat()) {
        if (id) fields.push(id);
      }
    }
    return fields;
  }, [rows]);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5">
        <span className={`inline-flex items-center gap-2 text-sm font-medium ${group.passwordStatus === "match"
          ? "text-emerald-700 dark:text-emerald-300" : "text-amber-800 dark:text-amber-300"}`}>
          {group.passwordStatus === "match" ? <CircleCheck className="size-4" /> : <TriangleAlert className="size-4" />}
          {passwordLabels[group.passwordStatus]}
        </span>
        <div className="flex items-center gap-2">
          <RevealAllButton ids={ids} reveal={reveal} />
          <JoinDuplicatesDialog group={group} />
        </div>
      </div>
      <ComparisonTable group={group} rows={rows} reveal={reveal} />
    </>
  );
}

function ComparisonTable({ group, rows, reveal }: {
  group: DuplicateGroup; rows: ReturnType<typeof comparisonRows>; reveal: Reveal;
}) {
  const { isDemo } = useJsonImported();
  const latest = useMemo(() => getRecentItems(group), [group]);
  const entries = group.entries;
  const showLinks = !isDemo && entries.some(({ item }) => isValidId(item.id));
  return (
    <div className="comparison-scroll" role="region" aria-label="Login comparison" tabIndex={0}>
      <table className="comparison" style={{ minWidth: `${8 + 12.5 * entries.length}rem` }}>
        <thead>
          <tr>
            <th scope="col">Login</th>
            {entries.map(entry => (
              <th scope="col" key={entry.index}>
                <div className="flex flex-col gap-1">
                  {entry.item.name}
                  <LoginIndicators entry={entry} latest={latest.size < entries.length && latest.has(entry.index)} />
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.name} data-different={row.different}>
              <th scope="row">
                {row.name}
                {row.different && <span className="sr-only"> differs</span>}
              </th>
              {entries.map(({ item, index }, i) => (
                <td key={index}>
                  <div className="max-h-40 overflow-auto">
                    <FieldValues values={row.cells[i]} name={row.name} login={item.name} reveal={reveal} />
                  </div>
                </td>
              ))}
            </tr>
          ))}
          {!rows.length && (
            <tr><td colSpan={entries.length + 1}>All compared fields match.</td></tr>
          )}
        </tbody>
        {showLinks && (
          <tfoot>
            <tr>
              <th scope="row">Bitwarden</th>
              {entries.map(entry => (
                <td key={entry.index}><OpenInBitwardenButton itemId={entry.item.id} /></td>
              ))}
            </tr>
          </tfoot>
        )}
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
          className="min-w-0 overflow-hidden rounded-xl border bg-card">
          <AccordionTrigger className="min-w-0 items-center gap-3 px-4 py-3 hover:bg-muted/40 hover:no-underline">
            <span className="flex min-w-0 flex-1 flex-col gap-1 [overflow-wrap:anywhere]">
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-semibold">{group.entries[0].item.name}</span>
                <span className="font-normal text-muted-foreground">{group.entries.length} logins</span>
                {(group.hasTotp || group.hasPasskey) && (
                  <ShieldCheck className="size-4 text-amber-700 dark:text-amber-300" aria-label="Protected login" />
                )}
              </span>
              <span className="text-xs font-normal text-muted-foreground">{group.username} · {reason(group)}</span>
            </span>
          </AccordionTrigger>

          <AccordionContent className="min-w-0 pb-0">
            <Comparison group={group} differences={differences} active={active} />
          </AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  );
}

export default function DuplicatesPage({ groups, active, retry }: {
  groups: DuplicateGroup[] | null | undefined;
  active: boolean;
  retry: () => void;
}) {
  const { changeCount } = useJsonImported();
  const [sort, setSort] = useState("desc");
  const [search, setSearch] = useState("");
  const [differences, setDifferences] = useState(false);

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

  const { related, protectedCount } = countLogins(visibleGroups);
  const count = visibleGroups.length;

  return (
    <section className="min-w-0 space-y-4">
      <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <h2 className="font-semibold text-foreground">{count} duplicate {count === 1 ? "group" : "groups"}</h2>
        {count > 0 && <>
          <span>·</span>
          <span>{related} related logins</span>
          <span className="inline-flex items-center gap-1.5" title="Logins with TOTP or passkeys">
            <ShieldCheck className="size-4" /> {protectedCount} protected {protectedCount === 1 ? "login" : "logins"}
          </span>
        </>}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <SearchInput className="min-w-48 flex-1 rounded-lg bg-card" label="Search duplicates" placeholder="Search duplicates…"
          value={search} onChange={setSearch} />
        <Select items={sortOptions} value={sort} onValueChange={value => value && setSort(value)}>
          <SelectTrigger className="w-48 bg-card" aria-label="Sort duplicate groups"><SelectValue /></SelectTrigger>
          <SelectContent>
            {sortOptions.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
          </SelectContent>
        </Select>
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <Checkbox checked={differences} onCheckedChange={value => setDifferences(value === true)} />
          Only differences
        </label>
      </div>

      {count === 0 && (
        <div className="flex flex-col items-center gap-3 py-8 text-muted-foreground">
          {search.trim() ? "No matching duplicate groups." : "No potential duplicates found."}
          {search.trim() && <Button variant="outline" size="sm" onClick={() => setSearch("")}>Clear search</Button>}
        </div>
      )}

      {/* Each join, undo or reset invalidates the current comparison and any open plan. */}
      <Groups key={changeCount} groups={visibleGroups} active={active} differences={differences} />
    </section>
  );
}
