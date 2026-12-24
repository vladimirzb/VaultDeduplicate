import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Copy, Info, Laptop, Merge, ShieldCheck, TriangleAlert, UserCheck } from "lucide-react";

import { LoginIndicators, OpenInBitwardenButton } from "@/components/LoginDetails";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useJsonImported } from "@/context/jsonImportedContext";
import type { DecryptedVault } from "@/lib/openInBitwarden";
import { prepareAutomaticJoin, type DuplicateAction, type JoinResult, type TotpChoice } from "@/lib/vault/applyJoin";
import { parseHttpUrl, type DuplicateEntry, type DuplicateGroup } from "@/lib/vault/findDuplicates";
import { countVaultItems, describeItemChange } from "@/lib/vault/vaultState";
import {
  extraFieldsWarning, formatRevision, generateJoinPlan, getMatchType, getRecentItems, getRevision,
  getUrlKey, getUrls, prepareManualReview, requiresReview, type JoinPlan, type JoinSource, type JoinUrl,
} from "@/lib/vault/joinDuplicates";

const steps = ["Select", "Verify", "Confirm"] as const;
type Step = typeof steps[number];
type Mode = "manual" | "automatic";
type Selections = Map<number, Set<number>>;

function count(n: number, noun: string) {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

function updateSet<T>(current: Set<T>, value: T, include: boolean) {
  const next = new Set(current);
  if (include) next.add(value);
  else next.delete(value);
  return next;
}

function StepHeader({ step, title }: { step: Step; title: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [title]);

  return (
    <DialogHeader className="shrink-0 flex-row items-center justify-between border-b py-5 pr-14 pl-6">
      <DialogTitle ref={heading} tabIndex={-1} className="text-lg leading-tight font-semibold outline-none">
        {title}
      </DialogTitle>
      <DialogDescription className="shrink-0 text-xs">
        <span className="sr-only">Step </span>{steps.indexOf(step) + 1} of {steps.length}
      </DialogDescription>
    </DialogHeader>
  );
}

function Login({ entry, latest }: { entry: DuplicateEntry; latest: boolean }) {
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
      <strong className="font-semibold">{entry.displayName}</strong>
      <LoginIndicators entry={entry} latest={latest} />
      <span className="ml-auto text-xs text-muted-foreground">
        <span className="sr-only">Modified </span>{formatRevision(entry)}
      </span>
    </span>
  );
}

function ExtraFieldsInfo({ source }: { source: JoinSource }) {
  const description = useId();
  return (
    <Tooltip>
      <TooltipTrigger delay={150} closeOnClick={false}
        render={<Button type="button" variant="ghost" size="icon-xs" />}
        aria-label={`Which fields won’t transfer from ${source.entry.displayName}?`}
        aria-describedby={description}
        className="-my-0.5 rounded-full align-middle hover:bg-amber-500/15 hover:text-inherit motion-safe:hover:scale-110 motion-reduce:transition-none">
        <Info aria-hidden="true" className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent id={description} role="tooltip" align="start"
        className="block space-y-1.5 p-3 [overflow-wrap:anywhere] motion-reduce:animate-none!">
        <p className="font-semibold">This login stays to prevent data loss.</p>
        {source.unmergedFields.map(({ path, missing }) => (
          <div key={path}>
            <code className="block">{path}</code>
            {missing ? "Missing from the kept login" : "Different value on the kept login"}
          </div>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}

function Warnings({ reasons, source, inline }: { reasons: string[]; source?: JoinSource; inline?: boolean }) {
  if (!reasons.length) return null;
  const text = reasons.map((reason, index) => (
    <span key={reason}>
      {index > 0 && " · "}{reason}
      {source && reason === extraFieldsWarning && <ExtraFieldsInfo source={source} />}
    </span>
  ));
  if (inline) return text;
  return (
    <Alert role="note" className="border-0 bg-transparent p-0 text-amber-800 dark:text-amber-300">
      <TriangleAlert className="size-3.5" />
      <AlertDescription className="text-xs leading-5 text-inherit">{text}</AlertDescription>
    </Alert>
  );
}

function LoginUrls({ entry, selected, changeUrl, collapsed }: {
  entry: DuplicateEntry;
  selected?: Set<number>;
  changeUrl?: (index: number, checked: boolean) => void;
  collapsed?: boolean;
}) {
  const urls = getUrls(entry.item);
  if (!urls.length) return <p className="text-xs text-muted-foreground">No supported URLs</p>;
  const Row = selected ? Label : "div";
  const list = urls.map(url => (
    <Row key={url.index} className="flex items-start gap-2 py-1 text-[13px] leading-5 font-normal">
      {selected && changeUrl && (
        <Checkbox checked={selected.has(url.index)} className="mt-0.5 after:-inset-y-1"
          aria-label={`Include ${url.uri} with ${getMatchType(url.match)} matching from ${entry.displayName}`}
          onCheckedChange={checked => changeUrl(url.index, checked === true)} />
      )}
      <span className="min-w-0 select-text break-all">
        {url.uri} <span className="text-muted-foreground">· {getMatchType(url.match)}</span>
      </span>
    </Row>
  ));
  if (!collapsed || urls.length === 1) return list;
  const hosts = urls.slice(0, 2).map(({ uri }) => parseHttpUrl(uri)?.hostname ?? "Other URL");
  return (
    <Accordion>
      <AccordionItem>
        <AccordionTrigger className="max-w-full flex-none items-center gap-1 py-0 text-[13px] font-normal text-muted-foreground">
          {hosts.join(" · ")}{urls.length > 2 && ` +${urls.length - 2}`}
        </AccordionTrigger>
        <AccordionContent className="pb-0">{list}</AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}

function SelectLogin({ entry, latest, choosingMain, selected, source, choose, changeUrl }: {
  entry: DuplicateEntry;
  latest: boolean;
  choosingMain: boolean;
  selected?: Set<number>;
  source?: JoinSource;
  choose: (action: "Keep" | "Join" | "Ignore") => void;
  changeUrl: (index: number, checked: boolean) => void;
}) {
  return (
    <section aria-label={entry.displayName} className="space-y-1.5 py-3.5">
      {choosingMain ? (
        <div className="flex items-center justify-between gap-3">
          <Login entry={entry} latest={latest} />
          <Button variant="outline" size="sm" aria-label={`Keep ${entry.displayName}`} onClick={() => choose("Keep")}>
            Keep
          </Button>
        </div>
      ) : (
        <Label className="cursor-pointer items-start leading-5 font-normal">
          <Checkbox className="mt-0.5" checked={!!selected} aria-label={`Join ${entry.displayName}`}
            onCheckedChange={checked => choose(checked === true ? "Join" : "Ignore")} />
          <Login entry={entry} latest={latest} />
        </Label>
      )}
      <div className={choosingMain ? undefined : "space-y-1 pl-6"}>
        <LoginUrls entry={entry} selected={selected} changeUrl={changeUrl} collapsed={!choosingMain && !selected} />
        {source && <>
          {source.warnings.length > 0 && (
            <Warnings reasons={[...source.warnings, "This login stays active"]} source={source} />
          )}
          {source.information.length > 0 && <p className="text-xs text-muted-foreground">{source.information.join(" · ")}</p>}
        </>}
      </div>
    </section>
  );
}

function UrlDetails({ url }: { url: JoinUrl }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="select-text break-all font-medium">{url.uri}</p>
      <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
        {getMatchType(url.match)} · {Array.from(url.sources, ({ entry }) => entry.displayName).join(", ")}
      </p>
    </div>
  );
}

const totpActions = {
  unchanged: "Leave unchanged",
  active: "Use as active TOTP",
  backup: "Save as hidden field",
};
type TotpAction = keyof typeof totpActions;
type ChangeTotp = (source: JoinSource, action: TotpAction) => void;

function TotpOption({ action, reason }: { action: TotpAction; reason?: string }) {
  return (
    <SelectItem value={action} disabled={!!reason} className="data-disabled:text-muted-foreground data-disabled:opacity-100">
      <span className="whitespace-normal">
        {totpActions[action]}
        {reason && <span className="block text-xs">{reason}</span>}
      </span>
    </SelectItem>
  );
}

function VerifyTotp({ result, onChange }: { result: JoinResult; onChange: ChangeTotp }) {
  const { plan, totp, totpBackups } = result;
  const sources = plan.sources.filter(source => source.totp);
  const eligible = sources.filter(source => source.totp === "copy");
  const differentKeys = eligible.some(source => source.entry.item.login?.totp !== eligible[0].entry.item.login?.totp);
  const backups = new Map(totpBackups.map(option => [option.source, option]));
  const hasBackups = totpBackups.some(option => option.fieldName);
  const copying = totp?.source.totp === "copy";
  const mainStatus = plan.main.totpStatus;
  return (
    <section role="group" aria-label="Two-factor authentication" className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
      <h3 className="text-[15px] font-semibold">Two-factor keys (TOTP)</h3>
      {mainStatus === "invalid" ? (
        <Warnings reasons={["The kept login has an invalid TOTP field. No keys can be transferred."]} />
      ) : (
        <Alert role="note" className="border-0 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-300">
          <ShieldCheck />
          <AlertDescription className="text-[13px] leading-5 text-inherit">
            {mainStatus === "configured" ? "The kept login’s active key stays unchanged. "
              : differentKeys ? "The keys differ. "
              : eligible.length > 1 && "These logins share a key. Choose at most one source. "}
            Only transfer keys for the same account. Anyone with access to this login can generate codes.
            {hasBackups && " Hidden fields may be revealed or autofilled."}
            {hasBackups && copying && " Clearing the active choice also clears its backups."}
          </AlertDescription>
        </Alert>
      )}
      {sources.map(source => {
        const { entry } = source;
        const name = entry.displayName;
        const active = totp?.source === source;
        const backup = backups.get(source);
        const blocked = source.totp === "restricted" ? "Check the organization, collections and setup key."
          : mainStatus === "invalid" ? "The kept TOTP field is invalid." : undefined;
        const activeReason = blocked ?? (source.totp === "conflict" ? "The kept login already has a different key."
          : totp && !active ? "Set the current source to Leave unchanged first." : undefined);
        const backupReason = blocked ?? (backup?.tooLong ? "This key is too long for a custom field."
          : backup ? undefined
          : mainStatus === "absent" && !copying ? "Choose an active key first."
          : active || source.totp === "identical" ? "This key is already active."
          : "This key is already active, backed up or listed above.");
        return (
          <div key={entry.index} className="space-y-2">
            <Label htmlFor={`totp-${entry.index}`} className="leading-5">{name}</Label>
            <Select<TotpAction> items={totpActions} value={active ? "active" : backup?.fieldName ? "backup" : "unchanged"}
              onValueChange={value => value && onChange(source, value)}>
              <SelectTrigger id={`totp-${entry.index}`} aria-label={`TOTP for ${name}`} className="h-9 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <TotpOption action="unchanged" />
                <TotpOption action="active" reason={activeReason} />
                <TotpOption action="backup" reason={backupReason} />
              </SelectContent>
            </Select>
            {blocked ? <Warnings reasons={["Transfer blocked", blocked]} />
              : source.totp === "identical" ? <p className="text-xs text-muted-foreground">Matches the active key.</p>
              : activeReason && backupReason && <p className="text-xs text-muted-foreground">{backupReason}</p>}
          </div>
        );
      })}
    </section>
  );
}

function SkippedUrls({ skipped }: { skipped: JoinPlan["skipped"] }) {
  return skipped.map(({ url, reason }) => (
    <div key={getUrlKey(url)} className="space-y-1 py-2">
      <UrlDetails url={url} />
      <Warnings reasons={["Skipped", reason]} />
    </div>
  ));
}

function VerifyJoin({ plan, verified, onVerify, automatic, onTotp }: {
  plan: JoinPlan;
  verified: Set<string>;
  onVerify: (key: string, checked: boolean) => void;
  automatic?: JoinResult;
  onTotp: ChangeTotp;
}) {
  const skipped = new Map(automatic?.omittedUrls.map(({ url, reason }) => [getUrlKey(url), reason]));
  const sharedWarnings = plan.urlsToAdd.length > 1
    ? plan.urlsToAdd[0].warnings.filter(reason => plan.urlsToAdd.every(url => url.warnings.includes(reason)))
    : [];
  return (
    <div className="grid gap-6 py-5 sm:has-[>aside]:grid-cols-[1.15fr_1fr]">
      <section className="min-w-0">
        <h3 className="mb-4 text-[15px] font-semibold">Websites</h3>
        {plan.urlsToAdd.some(requiresReview) && (
          <Alert role="note" className="mb-1 border-0 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-300">
            <TriangleAlert />
            <AlertDescription className="text-[13px] leading-5 text-inherit">
              Check each URL and match rule before allowing the main login to autofill. Unchecked sites are skipped.
              {sharedWarnings.map(reason => (
                <span key={reason} className="block font-medium">{reason === "Contains TOTP" ? "These sources use TOTP." : reason}</span>
              ))}
            </AlertDescription>
          </Alert>
        )}
        <div className="divide-y">
          <SkippedUrls skipped={plan.skipped} />
          {!plan.urlsToAdd.length && !plan.skipped.length && (
            <p className="text-muted-foreground">No new URLs to transfer.</p>
          )}
          {plan.urlsToAdd.map(url => {
            const key = getUrlKey(url);
            const needsVerification = requiresReview(url);
            const pending = needsVerification && !verified.has(key);
            const omitted = skipped.get(key);
            return (
              <section key={key} className="flex items-start gap-2.5 py-3.5 last:pb-0">
                {needsVerification && (
                  <Checkbox className="mt-0.5" checked={!pending}
                    aria-label={`I’ve checked this destination and its match rule. ${url.uri} · ${getMatchType(url.match)}`}
                    onCheckedChange={checked => onVerify(key, checked === true)} />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <UrlDetails url={url} />
                  <Warnings reasons={url.warnings.filter(reason => !sharedWarnings.includes(reason))} />
                  {!pending && omitted && <Warnings reasons={[omitted]} />}
                </div>
                {(pending || omitted) && (
                  <span className="text-xs font-medium text-amber-800 dark:text-amber-300">Skipped</span>
                )}
              </section>
            );
          })}
        </div>
      </section>
      {(!automatic || plan.sources.some(source => source.totp)) && (
        <aside className="min-w-0 space-y-4 border-t pt-4 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-6">
          {automatic ? <VerifyTotp result={automatic} onChange={onTotp} /> : (
            <>
              <h3 className="font-semibold">Manual checklist</h3>
              <p>Copy approved URLs and set their match rules in Bitwarden. TOTP keys stay with their original logins.</p>
              <Warnings reasons={["Check attachments and recent edits in Bitwarden before archiving or deleting any login."]} />
            </>
          )}
        </aside>
      )}
    </div>
  );
}

type Review = ReturnType<typeof prepareManualReview>;

const duplicateActions = {
  archive: "Archive duplicates",
  keep: "Keep duplicates active",
  remove: "Remove duplicates from export",
};

function ReviewChanges({ plan, review, automatic, latest, onActionChange, onApproveTotp }: {
  plan: JoinPlan;
  review: Review;
  automatic?: JoinResult;
  latest: Set<number>;
  onActionChange: (action: DuplicateAction) => void;
  onApproveTotp: (approved: boolean) => void;
}) {
  const [message, setMessage] = useState("");
  const { urls, skipped, candidates } = review;
  const active = automatic?.totp?.source;
  const action = automatic?.action;
  const removing = action === "remove";
  const optionalSource = automatic?.totp?.canArchiveOrRemove && action !== "keep" ? active : undefined;
  const approved = !!optionalSource && candidates.includes(optionalSource);
  // Keep the key source in its approval row even while it stays active.
  const rows = optionalSource ? [optionalSource, ...candidates.filter(source => source !== optionalSource)] : candidates;
  const retained = review.retained.filter(({ source }) => source !== optionalSource);
  const kept = retained.length === 1 ? retained[0].source.entry.displayName
    : !automatic && retained.length === 2 && !candidates.length ? "both logins"
    : count(retained.length, "login");
  const backups = automatic?.totpBackups.filter(option => option.fieldName) ?? [];
  const showKey = plan.main.totpStatus !== "absent" || plan.sources.some(source => source.totp);
  const showSummary = urls.length > 0 || showKey;
  const manualCheck = "Save and test the main login in Bitwarden, even if it’s newer. Check for attachments and changes made since the export. Attachment files are excluded.";

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Copied to clipboard.");
    } catch {
      setMessage("Unable to access the clipboard. Copy the URL manually.");
    }
  }

  return (
    <div className="join-review [overflow-wrap:anywhere]">
      {automatic && (showSummary || skipped.length > 0) && (
        <section aria-label="Changes to the kept login">
          {showSummary && (
            <dl className="grid grid-cols-[minmax(0,35%)_minmax(0,1fr)] gap-x-3 gap-y-2 rounded-lg bg-muted p-3 text-sm sm:grid-cols-[9rem_1fr] [&>dt]:text-muted-foreground">
              {urls.length > 0 && <>
                <dt>Adding</dt>
                <dd>
                  <Accordion>
                    <AccordionItem value="websites">
                      <AccordionTrigger className="flex-none gap-2 py-0 font-semibold">
                        {count(urls.length, "website")}
                      </AccordionTrigger>
                      <AccordionContent className="space-y-2 pt-2 pb-0">
                        {urls.map(url => <UrlDetails key={getUrlKey(url)} url={url} />)}
                      </AccordionContent>
                    </AccordionItem>
                  </Accordion>
                </dd>
              </>}
              {showKey && <>
                <dt>Active TOTP{active?.totp === "copy" && " from"}</dt>
                <dd className="font-semibold">{active?.totp === "copy" ? active.entry.displayName
                  : plan.main.totpStatus === "absent" ? "None" : "Unchanged"}</dd>
              </>}
              {backups.length > 0 && <>
                <dt>Hidden TOTP backups</dt>
                <dd className="font-semibold">{backups.length}</dd>
              </>}
            </dl>
          )}
          {backups.length > 0 && (
            <Warnings reasons={["Anyone with access to the kept login can reveal backup keys. Bitwarden may autofill matching fields."]} />
          )}
          <SkippedUrls skipped={skipped} />
        </section>
      )}
      {!automatic && (
        <section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3>{urls.length ? "Copy each URL and set its match rule" : "No URLs to copy"}</h3>
            {urls.length > 1 && (
              <Button variant="outline" onClick={() => copy(urls.map(url => url.uri).join("\n"))}>
                <Copy /> Copy {skipped.length ? "available" : "all"} URLs
              </Button>
            )}
          </div>
          <div className="divide-y">
            {urls.map(url => (
              <div key={getUrlKey(url)} className="flex items-center justify-between gap-3 py-3">
                <UrlDetails url={url} />
                <Button variant="outline" onClick={() => copy(url.uri)} aria-label={`Copy ${url.uri}`}><Copy /> Copy</Button>
              </div>
            ))}
          </div>
          {message && <p role="status">{message}</p>}
          <SkippedUrls skipped={skipped} />
        </section>
      )}

      {(rows.length > 0 || action === "keep") && (
        <section className="not-first:border-t">
          {automatic ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="duplicate-action" className="font-semibold">After joining<span className="sr-only"> duplicates</span></Label>
                <Select<DuplicateAction> items={duplicateActions} value={action}
                  onValueChange={value => value && onActionChange(value)}>
                  <SelectTrigger id="duplicate-action" className={removing ? "max-w-full text-destructive" : "max-w-full"}><SelectValue /></SelectTrigger>
                  <SelectContent alignItemWithTrigger={false} align="end" className="min-w-64">
                    {Object.entries(duplicateActions).map(([value, label]) => (
                      <SelectItem key={value} value={value} className={value === "remove" ? "text-destructive" : ""}>
                        <span className="whitespace-normal">{label}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {removing ? (
                <p className="text-xs font-medium text-destructive!">Removed logins are permanently excluded from the new export. Keep your original backup.</p>
              ) : (
                <p className="text-xs">{action === "keep"
                  ? "All sources stay active and can appear in future duplicate scans."
                  : "Archive requires a paid plan. Archived logins stay in the export. Future scans skip them."}</p>
              )}
            </>
          ) : (
            <>
              <h3>Archive candidates · {candidates.length}</h3>
              <Warnings reasons={[`${manualCheck} Archive requires a paid plan.`]} />
            </>
          )}
          {rows.map(source => (
            <div key={source.entry.index} className="space-y-1 pt-1">
              {source === optionalSource ? (
                <Label className="cursor-pointer items-start leading-5">
                  <Checkbox className="mt-0.5" checked={approved}
                    onCheckedChange={checked => onApproveTotp(checked === true)} />
                  <span>
                    <strong className={removing ? "text-destructive" : ""}>
                      {removing ? "Remove" : "Archive"} {source.entry.displayName}{removing && " from the local copy"}
                    </strong>
                    <span className="block text-xs font-normal leading-5 text-muted-foreground">
                      {removing && <strong className="text-destructive">This deletes the source login and its copy of the key. </strong>}
                      I’ve verified that {plan.main.displayName} {source.totp === "identical" ? "already has" : "will receive"} the same TOTP key.
                      {!approved && " Until checked, this login stays active as a backup."}
                    </span>
                  </span>
                </Label>
              ) : (
                <strong className={removing ? "text-destructive" : ""}>
                  {automatic && (removing ? "Remove " : "Archive ")}{source.entry.displayName}
                </strong>
              )}
              <OpenInBitwardenButton itemId={source.entry.item.id} />
              {source.information.length > 0 && (
                <p className="text-xs">{source.information.join(" · ")}. The main login keeps its folder and favorite settings.</p>
              )}
            </div>
          ))}
        </section>
      )}

      {retained.length > 0 && (
        <Alert role="note" className={`border-0 p-3 ${retained.some(item => item.reasons.length)
          ? "bg-amber-500/10 text-amber-800 dark:text-amber-300" : "bg-muted"}`}>
          <ShieldCheck className="size-4" aria-hidden="true" />
          <div className="space-y-1">
            <h3 className="text-sm">
              {automatic ? `${kept} ${retained.length === 1 ? "stays" : "stay"} active` : `Keep ${kept} active`}
            </h3>
            {retained.map(({ source, reasons }) => (
              <div key={source.entry.index} className="text-xs leading-5">
                {retained.length > 1 && <strong>{source.entry.displayName}{reasons.length > 0 && " · "}</strong>}
                <Warnings inline reasons={reasons} source={source} />
                {backups.some(option => option.source === source) && <span className="ml-2 font-semibold">Hidden backup only</span>}
                <OpenInBitwardenButton itemId={source.entry.item.id} />
              </div>
            ))}
          </div>
        </Alert>
      )}

      {!automatic && !candidates.length && (
        <section className="mt-3 border-t">
          <Warnings reasons={[manualCheck]} />
        </section>
      )}

      <Accordion>
        <AccordionItem value="details">
          <AccordionTrigger className="flex-none gap-2 text-xs text-muted-foreground">
            Details{plan.ignored.length > 0 && ` and ${count(plan.ignored.length, "ignored login")}`}
          </AccordionTrigger>
          <AccordionContent className="space-y-3">
            {plan.ignored.length > 0 && <p>Ignored · {plan.ignored.map(entry => entry.displayName).join(", ")}</p>}
            {backups.map(({ source, fieldName }) => (
              <div key={source.entry.index}>{source.entry.displayName} → {fieldName}</div>
            ))}
            <Login entry={plan.main} latest={latest.has(plan.main.index)} />
            {plan.sources.map(({ entry, information }) => (
              <div key={entry.index}>
                <Login entry={entry} latest={latest.has(entry.index)} />
                {information.length > 0 && <p className="text-xs">{information.join(" · ")}</p>}
              </div>
            ))}
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}

function JoinFlow({ group, vault, close }: {
  group: DuplicateGroup; vault: DecryptedVault; close: () => void;
}) {
  const { decryptedVault, originalVault, currentCounts, applyVaultChanges } = useJsonImported();
  const [step, setStep] = useState<Step>("Select");
  const [mode, setMode] = useState<Mode>("automatic");
  const [main, setMain] = useState<DuplicateEntry>();
  const [selections, setSelections] = useState<Selections>(new Map());
  const [verified, setVerified] = useState(new Set<string>());
  const [action, setAction] = useState<DuplicateAction>("archive");
  const [totpChoice, setTotpChoice] = useState<TotpChoice>();
  const [backupSources, setBackupSources] = useState(new Map<number, string>());
  const [confirmation, setConfirmation] = useState<JoinResult | null>(null);
  const latest = useMemo(() => getRecentItems(group), [group]);
  const isLatest = (entry: DuplicateEntry) => latest.size < group.entries.length && latest.has(entry.index);
  const current = vault === decryptedVault && group.entries.every(entry => vault.items[entry.index] === entry.item);
  const selecting = step === "Select";
  const isAutomatic = mode === "automatic" && !selecting;

  // The preview, final totals and applied snapshot must all come from the same plan.
  const { plan, selectedSources, review, automatic, itemSummary, error } = useMemo(() => {
    if (!current) return { error: "The vault changed. Close this dialog and start again." };
    if (!main || !selections.size) return {};
    const input = Array.from(selections, ([entryIndex, urls]) => ({ entryIndex, uriIndexes: [...urls] }));
    try {
      if (isAutomatic) {
        const result = prepareAutomaticJoin(vault, group, main.index, input, verified, {
          action, totp: totpChoice, backupSources,
        });
        return {
          plan: result.plan,
          automatic: result,
          itemSummary: describeItemChange(currentCounts, countVaultItems(result.newVault)),
          review: {
            urls: result.addedUrls, skipped: result.omittedUrls,
            candidates: action === "archive" ? result.archived : result.removed, retained: result.retained,
          },
        };
      }
      const plan = generateJoinPlan(group, main.index, input, selecting ? "automatic" : "manual");
      if (selecting) {
        return { plan, selectedSources: new Map(plan.sources.map(source => [source.entry, source])) };
      }
      return { plan, review: prepareManualReview(plan, verified) };
    } catch {
      return { error: "Unable to prepare this join. Review your selection." };
    }
  }, [current, vault, currentCounts, group, main, selections, verified, selecting, isAutomatic, action, totpChoice, backupSources]);

  function changeMain(entry?: DuplicateEntry) {
    setMain(entry);
    setSelections(new Map());
  }

  function choose(entry: DuplicateEntry, action: "Keep" | "Join" | "Ignore") {
    if (action === "Keep") return changeMain(entry);
    const next = new Map(selections);
    if (action === "Join") next.set(entry.index, new Set(getUrls(entry.item).map(url => url.index)));
    else next.delete(entry.index);
    setSelections(next);
  }

  function changeMode(next: Mode) {
    if (mode === next) return;
    resetTotp();
    if (vault !== originalVault) setVerified(new Set());
    setMode(next);
  }

  function chooseTotp(source: JoinSource, action: TotpAction) {
    const index = source.entry.index;
    if (action === "active") {
      setTotpChoice({ sourceIndex: index });
    } else if (totpChoice?.sourceIndex === index) {
      setTotpChoice(undefined);
      // Backups need an active key. An identical source leaves the existing key in place.
      if (source.totp === "copy") setBackupSources(new Map());
    } else {
      const next = new Map(backupSources);
      // Avoid predictable field names that a website could target for autofill.
      if (action === "backup") next.set(index, crypto.randomUUID().slice(0, 13));
      else next.delete(index);
      setBackupSources(next);
    }
  }

  function resetTotp() {
    setTotpChoice(undefined);
    setBackupSources(new Map());
  }

  function changeAction(next: DuplicateAction) {
    setConfirmation(null);
    setAction(next);
    if (totpChoice) setTotpChoice({ sourceIndex: totpChoice.sourceIndex });
  }

  function back() {
    if (step === "Confirm") {
      changeAction(action === "remove" ? "archive" : action);
      setStep("Verify");
    } else {
      resetTotp();
      setVerified(new Set());
      setStep("Select");
    }
  }

  const hasChanges = automatic && automatic.newVault !== automatic.expectedVault;
  const confirmed = hasChanges && confirmation === automatic;
  function apply() {
    if (step !== "Confirm" || !isAutomatic || !confirmed || !current ||
        !automatic || decryptedVault !== automatic.expectedVault) return;
    applyVaultChanges(automatic.expectedVault, automatic.newVault);
    close();
  }

  const title = selecting ? (main ? "Choose logins to join" : "Choose the login to keep")
    : step === "Verify" ? "Verify access"
    : isAutomatic ? "Confirm local join" : "Review manual join";
  const kept = plan?.main ?? main;
  const backups = automatic?.totpBackups.filter(option => option.fieldName).length ?? 0;

  return (
    <>
      <StepHeader step={step} title={title} />
      <div key={title} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 [overflow-wrap:anywhere] sm:px-6">
        {error && <p role="alert" className="py-4 text-destructive">{error}</p>}
        {current && (
          <div className="space-y-2 border-b py-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 basis-48 space-y-1">
                {kept && (
                  <div className="flex flex-wrap items-center gap-2">
                    {step !== "Confirm" || mode === "manual" ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-1 text-xs font-medium text-primary">
                        {step === "Confirm" ? "Edit in Bitwarden" : <><UserCheck className="size-3.5" /> Keeping</>}
                      </span>
                    ) : <span className="sr-only">Keeping</span>}
                    <strong className="font-semibold">{kept.displayName}</strong>
                    <LoginIndicators entry={kept} latest={selecting && isLatest(kept)} />
                  </div>
                )}
                {step === "Verify" && plan ? (
                  <Accordion>
                    <AccordionItem>
                      <AccordionTrigger className="max-w-full flex-none items-center gap-1 py-0 text-[13px] font-normal text-primary">
                        <span className="text-muted-foreground">{group.username} ·</span> Details
                      </AccordionTrigger>
                      <AccordionContent className="space-y-2 pt-2 pb-0">
                        <div className="text-xs text-muted-foreground">Modified {formatRevision(plan.main)}</div>
                        <LoginUrls entry={plan.main} />
                        {plan.sources.map(({ entry }) => <Login key={entry.index} entry={entry} latest={isLatest(entry)} />)}
                      </AccordionContent>
                    </AccordionItem>
                  </Accordion>
                ) : (
                  <div className="text-sm text-muted-foreground">
                    {group.username}{step === "Confirm" && !isAutomatic && " · Your local copy stays unchanged."}
                  </div>
                )}
                {selecting && kept && (
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    <LoginUrls entry={kept} collapsed />
                    <span>· <span className="sr-only">Modified </span>{formatRevision(kept)}</span>
                  </div>
                )}
              </div>
              {selecting && main && (
                <Button variant="outline" aria-label="Change login to keep" onClick={() => changeMain()}>Change</Button>
              )}
              {!selecting && kept && (
                <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                  {step === "Verify" && (
                    <div className="inline-flex gap-0.5 rounded-lg bg-muted p-1" role="group" aria-label="Join method">
                      {(["automatic", "manual"] as const).map(value => (
                        <Button key={value} aria-pressed={mode === value} size="sm"
                          variant={mode === value ? "default" : "ghost"} onClick={() => changeMode(value)}>
                          {value === "manual" ? "Manual" : "Automatic"}<span className="sr-only"> join</span>
                        </Button>
                      ))}
                    </div>
                  )}
                  {(step === "Verify" || isAutomatic) && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Laptop className="size-3.5" />
                      {isAutomatic ? "Local copy only" : "Edit in Bitwarden"}
                      {step === "Confirm" && " · Undo available"}
                    </span>
                  )}
                  <OpenInBitwardenButton itemId={kept.item.id} />
                </div>
              )}
            </div>
            {kept && getRevision(kept) === null && <Warnings reasons={["The main login’s modification date is unknown."]} />}
            {main && plan && plan.main.item !== main.item && (
              <Warnings reasons={["Manual review uses the main login from the original export. Local changes have not been applied to Bitwarden."]} />
            )}
            {kept && latest.size > 0 && !latest.has(kept.index) && getRevision(kept) !== null && (
              <Warnings reasons={["Another login is newer. Check which credentials to keep."]} />
            )}
          </div>
        )}

        {current && selecting && (
          <div className="divide-y">
            {group.entries.map(entry => entry !== main && (
              <SelectLogin key={entry.index} entry={entry} choosingMain={!main} latest={isLatest(entry)}
                selected={selections.get(entry.index)} source={selectedSources?.get(entry)}
                choose={action => choose(entry, action)}
                changeUrl={(index, checked) => {
                  const urls = selections.get(entry.index);
                  if (urls) setSelections(new Map(selections).set(entry.index, updateSet(urls, index, checked)));
                }} />
            ))}
          </div>
        )}
        {step === "Verify" && plan && (
          <VerifyJoin plan={plan} verified={verified} automatic={automatic} onTotp={chooseTotp}
            onVerify={(key, checked) => setVerified(updateSet(verified, key, checked))} />
        )}
        {step === "Confirm" && plan && review && (
          <>
            <ReviewChanges plan={plan} review={review} automatic={automatic} latest={latest}
              onActionChange={changeAction}
              onApproveTotp={approved => {
                setConfirmation(null);
                if (totpChoice) setTotpChoice({ ...totpChoice, approvedAction: approved && action !== "keep" ? action : undefined });
              }} />
            {automatic && (
              <div className="space-y-2 border-t py-4">
                <p className="text-xs text-muted-foreground">Check the credentials against your live vault. The latest edit may have the wrong password.</p>
                {hasChanges ? (
                  <Label className="cursor-pointer items-start gap-2.5 leading-5">
                    <Checkbox className="mt-0.5" checked={!!confirmed}
                      onCheckedChange={checked => setConfirmation(checked === true ? automatic : null)} />
                    <span>
                      I’ve verified the websites and credentials. I approve this join
                      {automatic.archived.length > 0 && ` and archiving ${count(automatic.archived.length, "login")}`}
                      {automatic.removed.length > 0 && ` and removing ${count(automatic.removed.length, "login")} from the export`}.
                      {automatic.removed.some(source => source.information.length > 0) && " I accept the listed folder and favorite changes."}
                    </span>
                  </Label>
                ) : (
                  <p role="status">No changes to apply.</p>
                )}
              </div>
            )}
          </>
        )}
      </div>

      <footer className="join-footer">
        <div role="status" aria-atomic="true" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
          {selecting && main && (
            <span>{selections.size} joining · {group.entries.length - selections.size - 1} ignored</span>
          )}
          {step === "Verify" && review && (
            <span>
              {count(review.urls.length, "website")}
              {review.skipped.length > 0 && ` · ${review.skipped.length} skipped`}
              {automatic && (automatic.totp || kept?.totpStatus === "configured") && " · 1 active key"}
              {backups > 0 && ` · ${count(backups, "backup")}`}
            </span>
          )}
          {step === "Confirm" && automatic && (
            <strong className={`whitespace-pre-line ${automatic.removed.length ? "text-destructive" : ""}`}>{itemSummary}</strong>
          )}
        </div>
        <div className="flex items-center justify-end gap-2">
          {step === "Select"
            ? <Button variant="outline" onClick={close}>Cancel</Button>
            : <Button variant="outline" onClick={back}><ArrowLeft /> Back</Button>}
          {step === "Select" && (
            <Button disabled={!plan} onClick={() => setStep("Verify")}>Review join <ArrowRight /></Button>
          )}
          {step === "Verify" && (
            <Button disabled={!review} onClick={() => setStep("Confirm")}>Review changes <ArrowRight /></Button>
          )}
          {step === "Confirm" && (isAutomatic
            ? <Button disabled={!confirmed || !current} onClick={apply}>Apply join locally</Button>
            : <Button onClick={close}>Done</Button>)}
        </div>
      </footer>
    </>
  );
}

export default function JoinDuplicatesDialog({ group }: { group: DuplicateGroup }) {
  const { decryptedVault } = useJsonImported();
  const [snapshot, setSnapshot] = useState<DecryptedVault | null>(null);

  return (
    <Dialog open={snapshot !== null} onOpenChange={open => setSnapshot(open ? decryptedVault : null)}>
      <DialogTrigger render={<Button size="sm" />}><Merge /> Join</DialogTrigger>
      <DialogContent className="join-dialog flex flex-col gap-0 overflow-hidden p-0">
        {snapshot && <JoinFlow group={group} vault={snapshot} close={() => setSnapshot(null)} />}
      </DialogContent>
    </Dialog>
  );
}
