import { useId, useLayoutEffect, useMemo, useState } from "react";
import { ChevronDown, CircleCheck, Pencil, ShieldAlert, TriangleAlert } from "lucide-react";

import JoinDuplicatesDialog from "@/components/join/JoinDuplicatesDialog";
import FieldValues from "@/components/shared/FieldValues";
import { LoginIndicators, OpenInBitwardenButton } from "@/components/shared/LoginDetails";
import RevealAllButton from "@/components/shared/RevealAllButton";
import { useReveal } from "@/components/shared/useReveal";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { comparisonRows } from "@/lib/vault/compareLogins";
import type { DetectionMode, DuplicateGroup } from "@/lib/vault/findDuplicates";
import { getRecentItems } from "@/lib/vault/joinDuplicates";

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

export default function DuplicateGroups({ groups, mode, differences, active, onEdit }: {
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
