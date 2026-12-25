import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Copy, Info, Laptop, Link2, Merge, Network, ShieldCheck, TriangleAlert, UserCheck } from "lucide-react";

import JoinDiagram from "@/components/JoinDiagram";
import { LoginIcons, LoginIndicators, OpenInBitwardenButton } from "@/components/LoginDetails";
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
import { prepareAutomaticJoin, withdrawArchiveApproval, type DuplicateAction, type FieldAction, type JoinResult, type PasskeyChoice, type TotpChoice } from "@/lib/vault/applyJoin";
import { parseHttpUrl, type DuplicateEntry, type DuplicateGroup } from "@/lib/vault/findDuplicates";
import { summarizeJoin, type JoinSummary } from "@/lib/vault/joinSummary";
import { countVaultItems, describeItemChange } from "@/lib/vault/vaultState";
import {
  expandedAutofillWarning, extraFieldsWarning, formatRevision, generateJoinPlan, getMatchType, getRecentItems, getRevision,
  getUrlKey, getUrls, passkeyWarning, prepareManualReview, requiresReview, type JoinPlan, type JoinSource, type JoinUrl,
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

// Avoid predictable custom field names that websites could target for autofill.
function backupId() {
  return crypto.randomUUID().slice(0, 13);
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
      <LoginIndicators item={entry.item} latest={latest} />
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
  const warnings = source?.warnings.filter(reason => reason !== passkeyWarning && reason !== source.detailDifference) ?? [];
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
          {warnings.length > 0 ? (
            <Warnings reasons={[...warnings, "This login stays active"]} source={source} />
          ) : (source.detailDifference || source.passkeys) && (
            <p className="text-xs text-muted-foreground">
              {source.detailDifference && `${source.detailDifference}. `}
              {source.passkeys ? "Stays active unless you copy all keys and approve archiving." : "Review before archiving."}
            </p>
          )}
          {source.information.length > 0 && <p className="text-xs text-muted-foreground">{source.information.join(" · ")}</p>}
        </>}
      </div>
    </section>
  );
}

function UrlDetails({ url, showTotp, checkboxId }: { url: JoinUrl; showTotp?: boolean; checkboxId?: string }) {
  const details = (
    <>
      <span className="block select-text break-all font-medium">{url.uri}</span>
      <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
        {getMatchType(url.match)} · {Array.from(url.sources, ({ entry, totp }) =>
          showTotp && totp ? `${entry.displayName} (TOTP)` : entry.displayName
        ).join(", ")}
      </span>
    </>
  );
  return checkboxId
    ? <Label htmlFor={checkboxId} className="block cursor-pointer space-y-1 leading-5 font-normal">{details}</Label>
    : <div className="min-w-0 space-y-1">{details}</div>;
}

type KeyAction = "unchanged" | "active" | "backup";
type ChangeTotp = (source: JoinSource, action: KeyAction, existing: boolean) => void;

function KeySelect({ kind, label, action, activeReason, backupReason, existing, onChange }: {
  kind: "TOTP" | "Passkey";
  label: string;
  action: KeyAction;
  activeReason?: string;
  backupReason?: string;
  existing?: boolean;
  onChange: (action: KeyAction) => void;
}) {
  const id = useId();
  const items = {
    unchanged: "Leave unchanged",
    active: kind === "TOTP" ? "Use as active TOTP" : "Use as active passkey",
    backup: existing ? "Use existing backup" : "Save as hidden field",
  };
  const reasons = { unchanged: undefined, active: activeReason, backup: backupReason };
  return (
    <>
      <Label htmlFor={id} className="leading-5">{label}</Label>
      <Select<KeyAction> items={items} value={action} onValueChange={value => value && onChange(value)}>
        <SelectTrigger id={id} aria-label={`${kind} for ${label}`} className="h-9 w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {(["unchanged", "active", "backup"] as const).map(value => (
            <SelectItem key={value} value={value} disabled={!!reasons[value]}
              className="data-disabled:text-muted-foreground data-disabled:opacity-100">
              <span className="whitespace-normal">
                {items[value]}
                {reasons[value] && <span className="block text-xs">{reasons[value]}</span>}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}

function VerifyTotp({ result, onChange }: { result: JoinResult; onChange: ChangeTotp }) {
  const { plan, totp, totpBackups } = result;
  const sources = plan.sources.filter(source => source.totp);
  const eligible = sources.filter(source => source.totp === "copy");
  const differentKeys = eligible.some(source => source.entry.item.login?.totp !== eligible[0].entry.item.login?.totp);
  const backups = new Map(totpBackups.map(option => [option.source, option]));
  const copying = totp?.source.totp === "copy";
  const mainStatus = plan.main.totpStatus;
  return (
    <section role="group" aria-label="Two-factor authentication" className="space-y-3">
      <h3><LoginIcons.totp aria-hidden="true" /> Two-factor keys (TOTP)</h3>
      {mainStatus === "invalid" ? (
        <Warnings reasons={["The kept login has an invalid TOTP field. No keys can be transferred."]} />
      ) : (
        <p className="text-[13px] leading-5 text-muted-foreground">
          {mainStatus === "configured" ? "The active key won’t change. "
            : differentKeys ? "Keys differ. "
            : eligible.length > 1 && "Shared key. Choose one source. "}
          Only copy keys for this account.
        </p>
      )}
      {sources.map(source => {
        const { entry } = source;
        const name = entry.displayName;
        const active = totp?.source === source;
        const backup = backups.get(source);
        const blocked = source.totp === "restricted" ? "Check the account, access, password reprompt and setup key."
          : mainStatus === "invalid" ? "The kept TOTP field is invalid." : undefined;
        const activeReason = blocked ?? (source.totp === "conflict" ? "The kept login already has a different key."
          : totp && !active ? "Set the current source to Leave unchanged first." : undefined);
        const backupReason = blocked ?? (backup?.tooLong ? "This key is too long for a custom field."
          : backup ? undefined
          : mainStatus === "absent" && !copying ? "Choose an active key first."
          : active || source.totp === "identical" ? "This key is already active."
          : "This key is already active, backed up or listed above.");
        return (
          <div key={entry.index} className="space-y-1">
            <KeySelect kind="TOTP" label={name} action={active ? "active" : backup?.selected ? "backup" : "unchanged"}
              activeReason={activeReason} backupReason={backupReason} existing={backup?.existing}
              onChange={value => onChange(source, value, !!backup?.existing)} />
            {blocked ? <Warnings reasons={["Transfer blocked", blocked]} />
              : source.totp === "identical" ? <p className="text-xs text-muted-foreground">Matches the active key.</p>
              : activeReason && backupReason && <p className="text-xs text-muted-foreground">{backupReason}</p>}
          </div>
        );
      })}
      {copying && totpBackups.some(option => option.selected) && (
        <p className="text-xs text-muted-foreground">Resetting the active key clears the TOTP backup choices.</p>
      )}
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

const fieldOptions = {
  archive: "Copy only if archived",
  copy: "Copy even if kept active",
  skip: "Leave on source only",
};

function VerifyJoin({ plan, verified, onVerify, automatic, onTotp, onPasskeys, onFields }: {
  plan: JoinPlan;
  verified: Set<string>;
  onVerify: (key: string, checked: boolean) => void;
  automatic?: JoinResult;
  onTotp: ChangeTotp;
  onPasskeys: (id: string, action: KeyAction) => void;
  onFields: (index: number, action: FieldAction) => void;
}) {
  const id = useId();
  const skipped = new Map(automatic?.omittedUrls.map(({ url, reason }) => [getUrlKey(url), reason]));
  const hasTotp = plan.sources.some(source => source.totp);
  const passkeys = automatic?.passkeys ?? [];
  // The heading covers autofill and each source shows TOTP. Both still require URL approval.
  const urlWarnings = (url: JoinUrl) =>
    url.warnings.filter(reason => reason !== "Contains TOTP" && reason !== expandedAutofillWarning);
  const sharedWarnings = plan.urlsToAdd.length > 1
    ? urlWarnings(plan.urlsToAdd[0]).filter(reason => plan.urlsToAdd.every(url => url.warnings.includes(reason)))
    : [];
  return (
    <div className="join-verify">
      <section aria-label="URLs">
        <h3><Link2 aria-hidden="true" className="text-primary" /> URLs</h3>
        {plan.urlsToAdd.some(requiresReview) && (
          <p className="text-[13px] leading-5 text-muted-foreground">Check each URL and match rule before allowing autofill.</p>
        )}
        <Warnings reasons={sharedWarnings} />
        <div className="divide-y">
          <SkippedUrls skipped={plan.skipped} />
          {!plan.urlsToAdd.length && !plan.skipped.length && (
            <p className="text-muted-foreground">No new URLs to transfer.</p>
          )}
          {plan.urlsToAdd.map((url, index) => {
            const key = getUrlKey(url);
            const needsVerification = requiresReview(url);
            const checkboxId = needsVerification ? `${id}-url-${index}` : undefined;
            const pending = needsVerification && !verified.has(key);
            const omitted = skipped.get(key);
            return (
              <section key={key} className="flex items-start gap-2.5 py-3.5 last:pb-0">
                {needsVerification && (
                  <Checkbox id={checkboxId} className="mt-0.5" checked={!pending}
                    aria-label={`I’ve checked this destination and its match rule. ${url.uri} · ${getMatchType(url.match)}`}
                    onCheckedChange={checked => onVerify(key, checked === true)} />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <UrlDetails url={url} showTotp checkboxId={checkboxId} />
                  <Warnings reasons={urlWarnings(url).filter(reason => !sharedWarnings.includes(reason))} />
                  {!pending && omitted && <Warnings reasons={[omitted]} />}
                </div>
                {(pending || omitted) && (
                  <span className="text-xs font-medium text-muted-foreground">Skipped</span>
                )}
              </section>
            );
          })}
        </div>
      </section>
      {automatic && hasTotp && <VerifyTotp result={automatic} onChange={onTotp} />}
      {automatic && automatic.customFields.size > 0 && (
        <section aria-label="Custom fields" className="space-y-3">
          <h3><LoginIcons.fields aria-hidden="true" /> Custom fields</h3>
          <p className="text-[13px] leading-5 text-muted-foreground">
            Copies go to {plan.main.displayName}. Originals stay on the source.
          </p>
          {plan.sources.map(source => {
            const fields = automatic.customFields.get(source);
            if (!fields) return null;
            const { index, displayName } = source.entry;
            const fieldId = `${id}-fields-${index}`;
            return (
              <div key={index} className="space-y-1">
                <Label htmlFor={fieldId} className="leading-5">{displayName} · {count(fields.count, "field")}</Label>
                <Select<FieldAction> items={fieldOptions} value={fields.action} disabled={!!fields.blocked}
                  onValueChange={value => value && onFields(index, value)}>
                  <SelectTrigger id={fieldId} aria-label={`Custom fields for ${displayName}`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    {Object.entries(fieldOptions).map(([value, label]) => (
                      <SelectItem key={value} value={value}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fields.blocked && <p className="text-xs text-muted-foreground">{fields.blocked}</p>}
              </div>
            );
          })}
        </section>
      )}
      {passkeys.length > 0 && (
        <section role="group" aria-label="Passkeys" className="space-y-3">
          <h3><LoginIcons.passkey aria-hidden="true" /> Passkeys</h3>
          <p className="text-[13px] leading-5 text-muted-foreground">
            {plan.main.hasPasskey ? "Existing passkey kept." : "Choose up to one for sign-in."}
            {" "}Hidden copies can’t sign in.
          </p>
          {passkeys.map(({ id, label, action, activeReason, backupReason }) => (
            <div key={id} className="space-y-1">
              <KeySelect kind="Passkey" label={label} action={action} activeReason={activeReason}
                backupReason={backupReason} onChange={value => onPasskeys(id, value)} />
              {activeReason && backupReason && <Warnings reasons={[...new Set([activeReason, backupReason])]} />}
            </div>
          ))}
        </section>
      )}
      {!automatic && (
        <section className="space-y-3">
          <h3>Manual checklist</h3>
          <p className="text-[13px] leading-5 text-muted-foreground">Copy approved URLs and match rules in Bitwarden. Passkeys and TOTP keys stay on their original logins.</p>
          <Warnings reasons={["Check attachments and recent edits before archiving or deleting a login."]} />
        </section>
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

function ReviewChanges({ plan, review, automatic, summary, latest, onActionChange, onApproveTotp, onArchive }: {
  plan: JoinPlan;
  review: Review;
  automatic?: JoinResult;
  summary?: JoinSummary;
  latest: Set<number>;
  onActionChange: (action: DuplicateAction) => void;
  onApproveTotp: (approved: boolean) => void;
  onArchive: (index: number, approved: boolean) => void;
}) {
  const [message, setMessage] = useState("");
  const { urls, skipped, candidates } = review;
  const active = automatic?.totp?.source;
  const action = automatic?.action;
  const removing = action === "remove";
  const optionalSource = automatic?.totp?.canArchiveOrRemove && action !== "keep" ? active : undefined;
  // Show each protected login once, in its approval row, even while it stays active.
  const choices = new Set(plan.sources.filter(source => source === optionalSource ||
    (action === "archive" && automatic?.archiveChoices.has(source))));
  const rows = [...choices, ...candidates.filter(source => !choices.has(source))];
  const retained = review.retained.filter(({ source }) => !choices.has(source));
  const kept = retained.length === 1 ? retained[0].source.entry.displayName
    : !automatic && retained.length === 2 && !candidates.length ? "both logins"
    : count(retained.length, "login");
  const backups = automatic?.totpBackups.filter(option => option.selected) ?? [];
  const passkeys = automatic?.passkeys ?? [];
  const activePasskey = passkeys.find(key => key.action === "active");
  const fields = [...backups, ...passkeys].filter(key => key.fieldName);
  const totpSources = new Map(backups.map(option => [option.source, option]));
  const passkeyBackups = new Map<JoinSource, { count: number; added: number }>();
  const unchanged = new Set<JoinSource>();
  for (const key of passkeys) {
    if (key.action === "unchanged") unchanged.add(key.source);
    if (key.action !== "backup") continue;
    const summary = passkeyBackups.get(key.source) ?? { count: 0, added: 0 };
    summary.count++;
    if (key.fieldName) summary.added++;
    passkeyBackups.set(key.source, summary);
  }
  const showKey = plan.main.totpStatus !== "absent" || plan.sources.some(source => source.totp);
  const copies = automatic ? [...automatic.customFields].filter(([, fields]) => fields.action === "copy" && !fields.blocked) : [];
  const showSummary = urls.length > 0 || showKey || !!activePasskey || passkeyBackups.size > 0 || copies.length > 0;
  const manualCheck = "Save and test the main login in Bitwarden, even if it’s newer. Check for attachments and changes made since the export. Attachment files are excluded.";

  function copyDetails(source: JoinSource) {
    const details = automatic?.archiveChoices.get(source);
    if (!details || !source.detailDifference) return null;
    const parts = [details.notes && "notes", details.fields > 0 && count(details.fields, "custom field")].filter(Boolean);
    return parts.length ? `Copy ${parts.join(" and ")} to ${plan.main.displayName}. ` : null;
  }

  function backupSummary(source: JoinSource) {
    const keys = passkeyBackups.get(source);
    const totp = totpSources.get(source);
    if (!keys && !totp) return null;
    const types = [keys && count(keys.count, "passkey"), totp && "1 TOTP key"].filter(Boolean);
    const added = (keys?.added ?? 0) + Number(!!totp?.fieldName);
    const saved = (keys?.count ?? 0) + Number(!!totp) - added;
    return (
      <div key={source.entry.index} className="text-xs leading-5 text-muted-foreground">
        {source.entry.displayName} · {types.join(" + ")}{added > 0 && ` → ${count(added, "new hidden field")}`}{saved > 0 && ` · ${saved} already saved`}
      </div>
    );
  }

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
                    <AccordionItem value="urls">
                      <AccordionTrigger className="flex-none gap-2 py-0 font-semibold">
                        {count(urls.length, "URL")}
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
              {(activePasskey || plan.main.hasPasskey) && <>
                <dt>Active passkey</dt>
                <dd className="font-semibold">{activePasskey ? `Copy from ${activePasskey.label}` : "Unchanged"}</dd>
              </>}
              {(backups.length > 0 || passkeyBackups.size > 0) && <>
                <dt>Key backups</dt>
                <dd>
                  <strong>{fields.length ? `Add ${count(fields.length, "hidden field")} to ${plan.main.displayName}` : "Already saved"}</strong>
                  {plan.sources.map(backupSummary)}
                </dd>
              </>}
              {copies.length > 0 && <>
                <dt>Custom fields</dt>
                <dd>{copies.map(([{ entry }, fields]) => (
                  <div key={entry.index}>Copy {count(fields.count, "field")} from {entry.displayName}</div>
                ))}</dd>
              </>}
            </dl>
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

      {(rows.length > 0 || action === "keep" || !!automatic?.archiveChoices.size) && (
        <section className="not-first:border-t">
          {automatic ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="duplicate-action" className="font-semibold">Original logins</Label>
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
                <p className="text-xs font-medium text-destructive!">Removal excludes the entire source login from the new export. No fields are deleted from the kept login. Keep your original backup.</p>
              ) : (
                <p className="text-xs">{action === "keep"
                  ? "All sources stay active and can appear in future duplicate scans."
                  : "Archive requires a paid plan. Archived logins keep their keys in the export. Future scans skip them."}</p>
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
              {choices.has(source) ? (
                <Label className="cursor-pointer items-start leading-5">
                  <Checkbox className="mt-0.5" checked={candidates.includes(source)}
                    onCheckedChange={checked => source === optionalSource
                      ? onApproveTotp(checked === true) : onArchive(source.entry.index, checked === true)} />
                  <span className="min-w-0 flex-1">
                    <strong className={removing ? "text-destructive" : ""}>
                      {removing ? "Remove" : "Archive"} {source.entry.displayName}{removing && " from the local copy"}
                    </strong>
                    <span className="block text-xs font-normal leading-5 text-muted-foreground">
                      {removing && <strong className="text-destructive">This deletes the source login and its copy of the key. </strong>}
                      {copyDetails(source)}
                      {source === active && `I’ve verified that ${plan.main.displayName} ${source.totp === "identical" ? "already has" : "will receive"} the same TOTP key.`}
                      {source === activePasskey?.source && " I’ve verified that the passkey is for this account."}
                    </span>
                  </span>
                  {candidates.includes(source) ? (
                    <span className={`rounded-md px-2 text-xs leading-5 ${removing ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary"}`}>
                      {removing ? "Will be removed" : "Will be archived"}
                    </span>
                  ) : (
                    <span className="rounded-md bg-muted px-2 text-xs leading-5 text-muted-foreground">Stays active</span>
                  )}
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
                <Warnings inline reasons={action !== "archive" ? reasons : reasons.filter(reason =>
                  !(reason === passkeyWarning && !unchanged.has(source)) &&
                  !(reason === "Contains TOTP" && totpSources.has(source)))} source={source} />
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

      <Accordion className={automatic ? "join-disclosures" : undefined}>
        {summary && (
          <AccordionItem value="diagram">
            <AccordionTrigger className="flex-none items-center gap-2 text-sm text-primary">
              <Network className="size-4" aria-hidden="true" /> Join diagram
            </AccordionTrigger>
            <AccordionContent onAnimationEnd={({ currentTarget }) => {
              if (currentTarget.hasAttribute("data-open")) currentTarget.scrollIntoView({ block: "nearest" });
            }}>
              <JoinDiagram join={summary} />
            </AccordionContent>
          </AccordionItem>
        )}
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
  const [backupSources, setBackupSources] = useState(new Map<number, string | null>());
  const [passkeys, setPasskeys] = useState(new Map<string, PasskeyChoice>());
  const [fieldActions, setFieldActions] = useState(new Map<number, FieldAction>());
  const [archiveApprovals, setArchiveApprovals] = useState(new Set<number>());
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
          action, totp: totpChoice, backupSources, passkeys, fieldActions, archiveApprovals,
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
  }, [current, vault, currentCounts, group, main, selections, verified, selecting, isAutomatic, action, totpChoice,
    backupSources, passkeys, fieldActions, archiveApprovals]);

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
    resetTransfers();
    if (vault !== originalVault) setVerified(new Set());
    setMode(next);
  }

  function chooseTotp(source: JoinSource, action: KeyAction, existing: boolean) {
    const index = source.entry.index;
    if (action === "active") {
      setTotpChoice({ sourceIndex: index });
    } else if (totpChoice?.sourceIndex === index) {
      setTotpChoice(undefined);
      // Backups need an active key. An identical source leaves the existing key in place.
      if (source.totp === "copy") setBackupSources(new Map());
    } else {
      const next = new Map(backupSources);
      if (action === "backup") next.set(index, existing ? null : backupId());
      else next.delete(index);
      setBackupSources(next);
    }
  }

  function choosePasskey(id: string, action: KeyAction) {
    const next = new Map(passkeys);
    if (action === "unchanged") next.delete(id);
    else next.set(id, action === "active" ? { action } : { action, id: backupId() });
    setPasskeys(next);
  }

  function resetTransfers() {
    setTotpChoice(undefined);
    setBackupSources(new Map());
    setPasskeys(new Map());
    setFieldActions(new Map());
    setArchiveApprovals(new Set());
  }

  function changeAction(next: DuplicateAction) {
    setConfirmation(null);
    setArchiveApprovals(new Set());
    setAction(next);
    if (totpChoice) setTotpChoice({ sourceIndex: totpChoice.sourceIndex });
  }

  function back() {
    if (step === "Confirm") {
      changeAction(action === "remove" ? "archive" : action);
      setStep("Verify");
    } else {
      resetTransfers();
      setVerified(new Set());
      setStep("Select");
    }
  }

  const summary = useMemo(() => step === "Confirm" && automatic ? summarizeJoin(automatic) : undefined, [step, automatic]);
  const hasChanges = automatic && automatic.newVault !== automatic.expectedVault;
  const confirmed = hasChanges && confirmation === automatic;
  function apply() {
    if (step !== "Confirm" || !isAutomatic || !confirmed || !current ||
        !automatic || !summary || decryptedVault !== automatic.expectedVault) return;
    applyVaultChanges(automatic, summary);
    close();
  }

  const title = selecting ? (main ? "Choose logins to join" : "Choose the login to keep")
    : step === "Verify" ? "Verify access"
    : isAutomatic ? "Confirm local join" : "Review manual join";
  const kept = plan?.main ?? main;
  const backups = automatic ? [...automatic.totpBackups, ...automatic.passkeys].filter(option => option.fieldName).length : 0;

  return (
    <>
      <StepHeader step={step} title={title} />
      <div key={title} className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 [overflow-wrap:anywhere] sm:px-6">
        {error && <p role="alert" className="py-4 text-destructive">{error}</p>}
        {current && (
          <div className="space-y-2 border-b py-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 basis-48 space-y-1">
                {kept && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-1 text-xs font-medium text-primary">
                      {step === "Confirm" && mode === "manual" ? "Edit in Bitwarden" : <><UserCheck className="size-3.5" /> Keeping</>}
                    </span>
                    <strong className="font-semibold">{kept.displayName}</strong>
                    <LoginIndicators item={kept.item} latest={selecting && isLatest(kept)} />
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
                  {step === "Confirm" && isAutomatic && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Laptop className="size-3.5" /> Local copy only · Undo available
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
            onPasskeys={choosePasskey}
            onFields={(index, action) => setFieldActions(new Map(fieldActions).set(index, action))}
            onVerify={(key, checked) => setVerified(updateSet(verified, key, checked))} />
        )}
        {step === "Confirm" && plan && review && (
          <>
            <ReviewChanges plan={plan} review={review} automatic={automatic} summary={summary} latest={latest}
              onActionChange={changeAction}
              onArchive={(index, approved) => {
                if (!automatic) return;
                setConfirmation(null);
                setArchiveApprovals(approved ? new Set(archiveApprovals).add(index)
                  : withdrawArchiveApproval(automatic, archiveApprovals, index));
              }}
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
                      I’ve verified the URLs and credentials. I approve this join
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
            <span className="sr-only">
              {count(review.urls.length, "URL")} to add.
              {review.skipped.length > 0 && ` ${review.skipped.length} skipped.`}
              {automatic && (automatic.totp || kept?.totpStatus === "configured") && " 1 active TOTP key."}
              {automatic?.passkeys.some(key => key.action === "active") && " 1 active passkey to copy."}
            </span>
          )}
          {step === "Verify" && backups > 0 && <span>{count(backups, "hidden field")} to add · Review original logins next</span>}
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
