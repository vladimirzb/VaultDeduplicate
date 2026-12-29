import { ArrowRight, Link2, LockKeyhole, ShieldCheck } from "lucide-react";
import { Login } from "./JoinLogins";
import { SkippedUrls, UrlDetails } from "./JoinUrls";
import JoinPreview from "./diagram/JoinPreview";
import { OpenInBitwardenButton } from "@/components/shared/LoginDetails";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { DuplicateAction, JoinResult } from "@/lib/vault/applyJoin";
import { getUrlKey, type JoinSource } from "@/lib/vault/joinDuplicates";
import type { JoinSummary } from "@/lib/vault/joinSummary";

export function count(n: number, noun: string) {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

const duplicateActions = {
  archive: "Archive duplicates",
  keep: "Keep duplicates active",
  remove: "Remove duplicates from export",
};

const actionDescriptions = {
  archive: "Archived logins keep their keys. Future scans skip them. A paid plan is required.",
  keep: "All sources stay active and can appear in future duplicate scans.",
  remove: "Removal excludes the entire source login from the new export. Keep your original backup.",
};

type ReviewProps = {
  result: JoinResult;
  summary: JoinSummary;
  latest: Set<number>;
  onActionChange: (action: DuplicateAction) => void;
  onApprove: (source: JoinSource, approved: boolean) => void;
};

function OriginalLogins({ result, onActionChange }: Pick<ReviewProps, "result" | "onActionChange">) {
  const { action } = result;
  const removing = action === "remove";
  const showActions = action !== "archive" || result.archived.length > 0 ||
    result.totp?.canArchiveOrRemove || result.archiveChoices.size > 0;
  if (!showActions) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-3">
      <Label htmlFor="duplicate-action" className="sr-only">Original logins</Label>
      <Select<DuplicateAction> items={duplicateActions} value={action}
        onValueChange={value => value && onActionChange(value)}>
        <SelectTrigger id="duplicate-action" className={removing ? "max-w-full text-destructive" : "max-w-full"}><SelectValue /></SelectTrigger>
        <SelectContent alignItemWithTrigger={false} align="start" className="min-w-64">
          {Object.entries(duplicateActions).map(([value, label]) => (
            <SelectItem key={value} value={value} className={value === "remove" ? "text-destructive" : ""}>
              <span className="whitespace-normal">{label}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p aria-live="polite" className={`min-w-0 flex-1 basis-56 text-xs ${removing ? "font-medium text-destructive" : "text-muted-foreground"}`}>
        {actionDescriptions[action]}
      </p>
    </div>
  );
}

function ActiveKeys({ result }: { result: JoinResult }) {
  const { plan, passkeys } = result;
  const active = result.totp?.source;
  const copyingTotp = active?.totp === "copy";
  const keptTotpStatus = plan.main.totpStatus === "absent" ? "None" : "Unchanged";
  const activePasskey = passkeys.find(key => key.action === "active");
  const showKey = plan.main.totpStatus !== "absent" || plan.sources.some(source => source.totp);
  return (
    <>
      {showKey && <>
        <dt>Active TOTP{copyingTotp && " from"}</dt>
        <dd className="font-semibold">{copyingTotp ? active.entry.displayName : keptTotpStatus}</dd>
      </>}
      {(activePasskey || plan.main.hasPasskey) && <>
        <dt>Active passkey</dt>
        <dd className="font-semibold">{activePasskey ? `Copy from ${activePasskey.label}` : "Unchanged"}</dd>
      </>}
    </>
  );
}

function KeyBackups({ plan, passkeys, backups, fieldCount }: {
  plan: JoinResult["plan"];
  passkeys: JoinResult["passkeys"];
  backups: JoinResult["totpBackups"];
  fieldCount: number;
}) {
  const totpSources = new Map(backups.map(option => [option.source, option]));
  const passkeyBackups = new Map<JoinSource, { count: number; added: number }>();
  for (const key of passkeys) {
    if (key.action !== "backup") continue;
    const summary = passkeyBackups.get(key.source) ?? { count: 0, added: 0 };
    summary.count++;
    if (key.fieldName) summary.added++;
    passkeyBackups.set(key.source, summary);
  }
  if (!backups.length && !passkeyBackups.size) return null;

  function backupSummary(source: JoinSource) {
    const keys = passkeyBackups.get(source);
    const totp = totpSources.get(source);
    if (!keys && !totp) return null;
    const types = [keys && count(keys.count, "passkey"), totp && "1 TOTP key"].filter(Boolean);
    const added = (keys?.added ?? 0) + Number(!!totp?.fieldName);
    const reused = (keys?.count ?? 0) + Number(!!totp) - added;
    return (
      <div key={source.entry.index} className="text-xs leading-5 text-muted-foreground">
        {source.entry.displayName} · {types.join(" + ")}{added > 0 && ` → ${count(added, "new hidden field")}`}{reused > 0 && ` · ${reused} already included`}
      </div>
    );
  }

  return (
    <>
      <dt>Key backups</dt>
      <dd>
        <strong>{fieldCount ? `Add ${count(fieldCount, "hidden field")} to ${plan.main.displayName}` : "Already saved"}</strong>
        {plan.sources.map(backupSummary)}
        <p className="mt-1 text-xs">Hidden backups can’t sign in or generate codes.</p>
      </dd>
    </>
  );
}

export default function ReviewChanges({ result, summary, latest, onActionChange, onApprove }: ReviewProps) {
  const { plan, addedUrls: urls, omittedUrls: skipped, passkeys } = result;
  const backups = result.totpBackups.filter(option => option.selected);
  const fields = [...backups, ...passkeys].filter(key => key.fieldName);
  const copies = [...result.customFields].filter(([, fields]) => fields.count > 0);
  return (
    <>
      <OriginalLogins result={result} onActionChange={onActionChange} />
      <SkippedUrls skipped={skipped} />
      <JoinPreview result={result} summary={summary} onApprove={onApprove} />
      <Accordion className="join-disclosures">
        {summary.sources.some(source => source.transfers.length) && (
          <span className="mr-auto inline-flex items-center gap-2 text-xs text-muted-foreground">
            {fields.length > 0 ? <><LockKeyhole className="size-4 text-primary" /> Backups use hidden fields</>
              : <><ArrowRight className="size-4 text-primary" /> Data to copy</>}
          </span>
        )}
        {urls.length > 0 && (
          <AccordionItem value="urls">
            <AccordionTrigger className="items-center gap-2 text-xs text-muted-foreground">
              <Link2 className="size-4" /> {count(urls.length, "URL")}
            </AccordionTrigger>
            <AccordionContent className="space-y-2">
              {urls.map(url => <UrlDetails key={getUrlKey(url)} url={url} />)}
            </AccordionContent>
          </AccordionItem>
        )}
        <AccordionItem value="checks">
          <AccordionTrigger className="items-center gap-2 text-xs text-muted-foreground">
            <ShieldCheck className="size-4" /> Checks
          </AccordionTrigger>
          <AccordionContent>
            <dl className="grid grid-cols-[minmax(0,35%)_minmax(0,1fr)] gap-x-3 gap-y-2 rounded-lg bg-muted p-3 text-sm sm:grid-cols-[9rem_1fr] [&>dt]:text-muted-foreground">
              <dt>Account check</dt>
              <dd>{plan.sources.every(source => source.credentialsMatch)
                ? "Usernames, passwords and access settings match in the export."
                : "Some credentials or access settings differ or can’t be compared. Check the warnings above."}</dd>
              {(urls.length > 0 || skipped.length > 0) && <>
                <dt>URL transfers</dt>
                <dd>{urls.length} to add · {skipped.length} skipped</dd>
              </>}
              <ActiveKeys result={result} />
              <KeyBackups plan={plan} backups={backups} passkeys={passkeys} fieldCount={fields.length} />
              {copies.length > 0 && <>
                <dt>Custom fields</dt>
                <dd>{copies.map(([{ entry }, fields]) => (
                  <div key={entry.index}>Copy {count(fields.count, "field")} from {entry.displayName}</div>
                ))}</dd>
              </>}
            </dl>
            <p className="mt-2 text-xs text-muted-foreground">The app can’t test live sign-ins. The latest edit may have the wrong password.</p>
          </AccordionContent>
        </AccordionItem>
        <AccordionItem value="details">
          <AccordionTrigger className="flex-none gap-2 text-xs text-muted-foreground">
            Details{plan.ignored.length > 0 && ` and ${count(plan.ignored.length, "ignored login")}`}
          </AccordionTrigger>
          <AccordionContent className="space-y-3">
            {plan.ignored.length > 0 && <p>Ignored · {plan.ignored.map(entry => entry.displayName).join(", ")}</p>}
            {fields.map(field => (
              <div key={field.fieldName}>{"label" in field ? field.label : field.source.entry.displayName} → {field.fieldName}</div>
            ))}
            <Login entry={plan.main} latest={latest.has(plan.main.index)} />
            <OpenInBitwardenButton itemId={plan.main.item.id} />
            {plan.sources.map(({ entry, information }) => (
              <div key={entry.index}>
                <Login entry={entry} latest={latest.has(entry.index)} />
                <OpenInBitwardenButton itemId={entry.item.id} />
                {information.length > 0 && <p className="text-xs">{information.join(" · ")}</p>}
              </div>
            ))}
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </>
  );
}
