import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Copy, Info, Merge, TriangleAlert } from "lucide-react";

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
import type { DuplicateEntry, DuplicateGroup } from "@/lib/vault/findDuplicates";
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

function StepHeader({ step, title, subtitle }: { step: Step; title: string; subtitle: string }) {
  const index = steps.indexOf(step);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [step]);

  return (
    <DialogHeader className="shrink-0 gap-2 border-b px-5 py-4">
      <ol aria-label="Join progress" className="flex items-center gap-2 pr-6 text-xs font-medium">
        {steps.map((name, i) => (
          <li key={name} aria-current={name === step ? "step" : undefined}
            className={`flex items-center gap-1.5 ${i <= index ? "text-primary" : "text-muted-foreground"}`}>
            {i > 0 && <span aria-hidden="true" className="h-px w-4 bg-border sm:w-9" />}
            <span className={`grid size-5 place-items-center rounded-full ${i === index
              ? "bg-primary text-primary-foreground" : i < index ? "bg-secondary" : "bg-muted"}`}>
              {i < index ? <Check className="size-3.5" /> : i + 1}
            </span>
            {name}
          </li>
        ))}
      </ol>
      <DialogTitle ref={heading} tabIndex={-1} className="mt-1 text-lg font-semibold leading-tight outline-none">
        {title}
      </DialogTitle>
      <DialogDescription className="text-xs [overflow-wrap:anywhere]">{subtitle}</DialogDescription>
    </DialogHeader>
  );
}

function Login({ entry, latest, name = entry.item.name }: { entry: DuplicateEntry; latest: boolean; name?: string }) {
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <strong className="font-semibold [overflow-wrap:anywhere]">{name}</strong>
        <LoginIndicators entry={entry} latest={latest} />
      </div>
      <div className="text-xs text-muted-foreground">Modified {formatRevision(entry)}</div>
    </div>
  );
}

function ExtraFieldsInfo({ source }: { source: JoinSource }) {
  const description = useId();
  return (
    <Tooltip>
      <TooltipTrigger delay={150} closeOnClick={false}
        render={<Button type="button" variant="ghost" size="icon-xs" />}
        aria-label={`Which fields won’t transfer from ${source.entry.item.name}?`}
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

function Warnings({ reasons, source }: { reasons: string[]; source?: JoinSource }) {
  if (!reasons.length) return null;
  return (
    <Alert role="note" className="border-0 bg-transparent p-0 text-amber-800 dark:text-amber-300">
      <TriangleAlert className="size-3.5" />
      <AlertDescription className="text-xs leading-5 text-inherit">
        {reasons.map((reason, index) => (
          <span key={reason}>
            {index > 0 && " · "}{reason}
            {source && reason === extraFieldsWarning && <ExtraFieldsInfo source={source} />}
          </span>
        ))}
      </AlertDescription>
    </Alert>
  );
}

function SelectLogin({ entry, latest, main, selected, source, choose, changeUrl }: {
  entry: DuplicateEntry;
  latest: boolean;
  main?: DuplicateEntry;
  selected?: Set<number>;
  source?: JoinSource;
  choose: (action: "Keep" | "Join" | "Ignore") => void;
  changeUrl: (index: number, checked: boolean) => void;
}) {
  const urls = getUrls(entry.item);
  const action = main === entry ? "Keep" : selected ? "Join" : "Ignore";
  return (
    <section aria-label={entry.item.name} className="space-y-2.5 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Login entry={entry} latest={latest} />
        <div role="group" aria-label={`Action for ${entry.item.name}`} className="flex gap-0.5 rounded-lg bg-muted p-0.5">
          {(["Keep", "Join", "Ignore"] as const).map(label => (
            <Button key={label} size="sm" aria-pressed={action === label}
              variant={action === label ? label === "Ignore" ? "outline" : "default" : "ghost"}
              disabled={label === "Join" && (!main || main === entry)} onClick={() => choose(label)}>
              {label}
            </Button>
          ))}
        </div>
      </div>
      {urls.length === 0 && <p className="text-xs text-muted-foreground">No supported URLs</p>}
      {urls.map(url => (
        <Label key={url.index} className="items-start text-xs leading-5">
          {selected && (
            <Checkbox checked={selected.has(url.index)} className="mt-0.5"
              aria-label={`Include ${url.uri} with ${getMatchType(url.match)} matching`}
              onCheckedChange={checked => changeUrl(url.index, checked === true)} />
          )}
          <span className="min-w-0 flex-1 select-text break-all">{url.uri}</span>
          <span className="text-muted-foreground">{getMatchType(url.match)}</span>
        </Label>
      ))}
      {source && <>
        <Warnings reasons={source.warnings} source={source} />
        {source.information.length > 0 && <p className="text-xs text-muted-foreground">{source.information.join(" · ")}</p>}
      </>}
    </section>
  );
}

function UrlDetails({ url }: { url: JoinUrl }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="select-text break-all font-medium">{url.uri}</p>
      <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
        {getMatchType(url.match)} · From {Array.from(url.sources, ({ entry }) => entry.item.name).join(", ")}
      </p>
    </div>
  );
}

function loginName(plan: JoinPlan, entry: DuplicateEntry) {
  const name = entry.item.name;
  const repeated = (entry !== plan.main && plan.main.item.name === name)
    || plan.sources.some(source => source.entry !== entry && source.entry.item.name === name);
  return repeated ? `${name} · Item ${entry.index + 1}` : name;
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
    <section role="group" aria-label="Two-factor authentication" className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
      <h3 className="font-semibold">Two-factor authentication (TOTP)</h3>
      {mainStatus === "configured" ? (
        <p className="text-xs text-muted-foreground">The kept login’s active key stays unchanged.</p>
      ) : mainStatus === "invalid" ? (
        <Warnings reasons={["The kept login has an invalid TOTP field. No keys can be transferred."]} />
      ) : eligible.length > 1 && (
        <p className="text-xs text-muted-foreground">
          {hasBackups ? "Clearing the active choice also clears its backups."
            : differentKeys ? "The keys differ. Choose one active key before backing up others."
            : "These logins share a key. Choose at most one source."}
        </p>
      )}
      {sources.map(source => {
        const { entry } = source;
        const name = loginName(plan, entry);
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
          <div key={entry.index} className="space-y-1">
            <Label htmlFor={`totp-${entry.index}`} className="leading-5">{name}</Label>
            <Select<TotpAction> items={totpActions} value={active ? "active" : backup?.fieldName ? "backup" : "unchanged"}
              onValueChange={value => value && onChange(source, value)}>
              <SelectTrigger id={`totp-${entry.index}`} aria-label={`TOTP for ${name}`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <TotpOption action="unchanged" />
                <TotpOption action="active" reason={activeReason} />
                <TotpOption action="backup" reason={backupReason} />
              </SelectContent>
            </Select>
            {blocked ? <Warnings reasons={["Transfer blocked", blocked]} /> : (
              <p className="text-xs text-muted-foreground">
                {source.totp === "identical" ? "Matches the active key. Select it to review this source."
                  : activeReason && backupReason ? backupReason
                  : `Modified ${formatRevision(entry)}`}
              </p>
            )}
          </div>
        );
      })}
      {(eligible.length > 0 || backups.size > 0) && (
        <Warnings reasons={[`Only transfer keys for the same account. Anyone with access can generate codes.${hasBackups ? " Hidden fields may be revealed or autofilled." : ""}`]} />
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

function VerifyJoin({ plan, mode, setMode, verified, onVerify, automatic, onTotp }: {
  plan: JoinPlan;
  mode: Mode;
  setMode: (mode: Mode) => void;
  verified: Set<string>;
  onVerify: (key: string, checked: boolean) => void;
  automatic: JoinResult | null;
  onTotp: ChangeTotp;
}) {
  const skipped = new Map(automatic?.omittedUrls.map(({ url, reason }) => [getUrlKey(url), reason]));
  const sharedWarnings = plan.urlsToAdd.length > 1
    ? plan.urlsToAdd[0].warnings.filter(reason => plan.urlsToAdd.every(url => url.warnings.includes(reason)))
    : [];
  return (
    <div className="space-y-4 py-4">
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="group" aria-label="Join method">
        {(["manual", "automatic"] as const).map(value => (
          <Button key={value} aria-pressed={mode === value} variant={mode === value ? "default" : "ghost"}
            onClick={() => setMode(value)}>
            {value === "manual" ? "Manual join" : "Automatic join"}
          </Button>
        ))}
      </div>
      <p className="text-muted-foreground">
        {mode === "manual"
          ? "Copy approved URLs in the next step and edit Bitwarden yourself. Your local copy stays unchanged."
          : "Apply changes to the local copy only. Your original file and online vault stay unchanged."}
      </p>

      <div className="grid gap-5 border-t pt-4 sm:has-[>aside]:grid-cols-[1.17fr_1fr]">
        <div className="min-w-0">
          <h3 className="font-semibold">Verify websites</h3>
          {plan.urlsToAdd.some(requiresReview) && (
            <div className="mt-2 space-y-1 rounded-md bg-amber-500/10 p-2">
              <Warnings reasons={["Check each address and match rule before allowing the main login’s credentials there. Unchecked sites are skipped."]} />
              {sharedWarnings.length > 0 && <p className="pl-5 text-xs font-medium text-amber-800 dark:text-amber-300">Shared warnings · {sharedWarnings.join(" · ")}</p>}
            </div>
          )}
          <div className="divide-y">
            <SkippedUrls skipped={plan.skipped} />
            {!plan.urlsToAdd.length && !plan.skipped.length && (
              <p className="py-4">No new URLs to transfer. Review the source logins in the next step.</p>
            )}
            {plan.urlsToAdd.map(url => {
              const key = getUrlKey(url);
              const needsVerification = requiresReview(url);
              const pending = needsVerification && !verified.has(key);
              const omitted = skipped.get(key);
              return (
                <section key={key} className="flex items-start gap-2.5 py-3">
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
                  <span className={`shrink-0 text-xs font-medium ${pending || omitted
                    ? "text-amber-800 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-300"}`}>
                    {pending || omitted ? "Skipped" : mode === "manual" ? "Ready to copy" : "To add"}
                  </span>
                </section>
              );
            })}
          </div>
        </div>
        {(!automatic || automatic.plan.sources.some(source => source.totp)) && (
          <aside className="min-w-0 space-y-3 border-t pt-4 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-5">
            {automatic ? <VerifyTotp result={automatic} onChange={onTotp} /> : (
              <>
                <h3 className="font-semibold">Manual checklist</h3>
                <p>Copy approved URLs with their match rules in Bitwarden. TOTP keys stay with their original logins.</p>
                <Warnings reasons={["Check attachments and recent edits in Bitwarden before archiving or deleting any login."]} />
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

type Review = ReturnType<typeof prepareManualReview>;

const duplicateActions = {
  archive: "Archive duplicates (recommended)",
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
  const { urls, skipped, candidates, retained } = review;
  const active = automatic?.totp?.source;
  const action = automatic?.action;
  const removing = action === "remove";
  const optionalSource = automatic?.totp?.canArchiveOrRemove && action !== "keep" ? active : undefined;
  const rows = optionalSource ? [optionalSource, ...candidates.filter(source => source !== optionalSource)] : candidates;
  const backups = automatic?.totpBackups.filter(option => option.fieldName) ?? [];

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Copied to clipboard.");
    } catch {
      setMessage("Unable to access the clipboard. Copy the URL manually.");
    }
  }

  return (
    <div className="join-review divide-y [overflow-wrap:anywhere]">
      {automatic ? (
        <section aria-label="Changes to the kept login">
          <dl className="grid gap-3 rounded-lg bg-muted p-3 sm:grid-cols-[1fr_1.6fr_1fr]">
            <div>
              <dt className="text-xs text-muted-foreground">Websites to add</dt>
              <dd className="font-semibold">{urls.length}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Active TOTP</dt>
              <dd className="font-semibold">{active?.totp === "copy" ? loginName(plan, active.entry)
                : plan.main.totpStatus === "absent" ? "None" : "Unchanged"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Hidden TOTP backups</dt>
              <dd className="font-semibold">{backups.length}</dd>
            </div>
          </dl>
          {backups.length > 0 && (
            <Warnings reasons={["Anyone with access to the kept login can reveal backup keys. Bitwarden may autofill matching fields."]} />
          )}
          <SkippedUrls skipped={skipped} />
        </section>
      ) : (
        <section>
          <h3>URLs to copy · {urls.length}</h3>
          {urls.length > 0 && <p>Add each URL separately in Bitwarden and set the match rule shown below.</p>}
          {urls.map(url => (
            <div key={getUrlKey(url)} className="flex items-center justify-between gap-3">
              <UrlDetails url={url} />
              <Button size="sm" variant="outline" onClick={() => copy(url.uri)}><Copy /> Copy</Button>
            </div>
          ))}
          {urls.length > 1 && (
            <Button variant="outline" size="sm" onClick={() => copy(urls.map(url => url.uri).join("\n"))}>
              <Copy /> Copy {skipped.length ? "available" : "all"} URLs
            </Button>
          )}
          {message && <p role="status">{message}</p>}
          <SkippedUrls skipped={skipped} />
        </section>
      )}

      {(!automatic || rows.length > 0 || action === "keep") && (
        <section>
          {automatic ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="duplicate-action" className="font-semibold">After joining duplicates</Label>
                <Select<DuplicateAction> items={duplicateActions} value={action}
                  onValueChange={value => value && onActionChange(value)}>
                  <SelectTrigger id="duplicate-action" className="w-full sm:w-72"><SelectValue /></SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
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
                  : "Bitwarden Archive requires a paid plan. Archived logins stay in the export. Future scans skip them."}</p>
              )}
            </>
          ) : (
            <>
              <h3>Archive candidates · {candidates.length}</h3>
              {candidates.length > 0 && (
                <Warnings reasons={["Save and test the main login in Bitwarden. Check each source for attachments and changes made since the export. Encrypted JSON excludes attachment files. Archive requires a paid plan."]} />
              )}
            </>
          )}
          {rows.map(source => (
            <div key={source.entry.index} className="space-y-1">
              {source === optionalSource ? (
                <Label className={`cursor-pointer items-start rounded-lg border p-3 leading-5 ${removing
                  ? "border-destructive/40 bg-destructive/5" : "bg-muted/40"}`}>
                  <Checkbox className="mt-0.5" checked={candidates.includes(source)}
                    onCheckedChange={checked => onApproveTotp(checked === true)} />
                  <span>
                    <strong className={removing ? "text-destructive" : ""}>
                      {removing ? "Remove" : "Archive"} {loginName(plan, source.entry)}{removing && " from the local copy"}.
                    </strong>
                    <span className="block text-xs font-normal leading-5">
                      {removing && "This deletes the source login and its copy of the key. "}
                      I’ve verified that {loginName(plan, plan.main)} {source.totp === "identical" ? "already has" : "will receive"} the same TOTP key.
                    </span>
                  </span>
                </Label>
              ) : (
                <strong className={removing ? "text-destructive" : ""}>
                  {automatic && (removing ? "Remove " : "Archive ")}{loginName(plan, source.entry)}
                </strong>
              )}
              {(source !== optionalSource || candidates.includes(source)) && <OpenInBitwardenButton itemId={source.entry.item.id} />}
              {source.information.length > 0 && (
                <p className="text-xs">{source.information.join(" · ")}. The main login keeps its folder and favorite settings.</p>
              )}
            </div>
          ))}
        </section>
      )}

      {retained.length > 0 && (
        <section>
          <h3>{automatic ? "Kept active" : "Keep for review"} · {retained.length}</h3>
          {retained.map(({ source, reasons }) => (
            <div key={source.entry.index} className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <strong>{loginName(plan, source.entry)}</strong>
                {backups.some(option => option.source === source) && <span className="text-xs">Hidden backup only</span>}
                <OpenInBitwardenButton itemId={source.entry.item.id} />
              </div>
              <Warnings reasons={reasons} source={source} />
            </div>
          ))}
        </section>
      )}

      <Accordion multiple>
        {plan.ignored.length > 0 && (
          <AccordionItem value="ignored">
            <AccordionTrigger>Ignored items · {plan.ignored.length}</AccordionTrigger>
            <AccordionContent>{plan.ignored.map(entry => entry.item.name).join(", ")}</AccordionContent>
          </AccordionItem>
        )}
        <AccordionItem value="details">
          <AccordionTrigger>View detailed changes</AccordionTrigger>
          <AccordionContent className="space-y-3">
            {automatic && urls.map(url => <UrlDetails key={getUrlKey(url)} url={url} />)}
            {backups.map(({ source, fieldName }) => (
              <div key={source.entry.index}>{loginName(plan, source.entry)} → {fieldName}</div>
            ))}
            {plan.sources.map(({ entry, information }) => (
              <div key={entry.index}>
                <Login entry={entry} latest={latest.has(entry.index)} name={loginName(plan, entry)} />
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

  function choose(entry: DuplicateEntry, action: "Keep" | "Join" | "Ignore") {
    if (action === "Keep") {
      if (main === entry) return;
      setMain(entry);
      setSelections(new Map());
    } else if (main === entry && action === "Ignore") {
      setMain(undefined);
      setSelections(new Map());
    } else {
      const next = new Map(selections);
      if (action === "Join" && main && main !== entry && !next.has(entry.index)) {
        next.set(entry.index, new Set(getUrls(entry.item).map(url => url.index)));
      } else if (action === "Ignore") {
        next.delete(entry.index);
      }
      setSelections(next);
    }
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

  const title = step === "Select" ? "Choose logins to join"
    : step === "Verify" ? "Verify websites and credentials"
    : isAutomatic ? "Confirm local changes" : "Review manual changes";
  const subtitle = step === "Select" ? "Keep one login, then choose which others to join. Ignored logins stay unchanged."
    : step === "Verify" ? "Check where this login can be used."
    : isAutomatic ? "Only your working copy will change. You can undo this join before closing the vault."
    : "Follow these steps in Bitwarden. No changes will be applied here.";

  return (
    <>
      <StepHeader step={step} title={title} subtitle={subtitle} />
      <div key={step} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5">
        {error && <p role="alert" className="py-4 text-destructive">{error}</p>}
        {current && (
          <div className="space-y-2 border-b py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 [overflow-wrap:anywhere]">
                {step !== "Select" && main && (
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-primary">Keep</span>
                    <strong className="font-semibold">{plan ? loginName(plan, plan.main) : main.item.name}</strong>
                    <LoginIndicators entry={plan?.main ?? main} latest={isLatest(main)} />
                    <span className="text-xs text-muted-foreground">Modified {formatRevision(main)}</span>
                  </div>
                )}
                <span className="text-muted-foreground">{group.username}</span>
              </div>
              {step !== "Select" && main && <OpenInBitwardenButton itemId={main.item.id} />}
            </div>
            {main && getRevision(main) === null && <Warnings reasons={["The main login’s modification date is unknown."]} />}
            {main && plan && plan.main.item !== main.item && (
              <Warnings reasons={["Manual review uses the main login from the original export. Local changes have not been applied to Bitwarden."]} />
            )}
            {main && latest.size > 0 && !latest.has(main.index) && getRevision(main) !== null && (
              <Warnings reasons={["Another login is newer. Check which credentials to keep."]} />
            )}
          </div>
        )}

        {current && step === "Select" && (
          <div className="divide-y">
            {group.entries.map(entry => (
              <SelectLogin key={entry.index} entry={entry} main={main} latest={isLatest(entry)}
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
          <VerifyJoin plan={plan} mode={mode} setMode={value => {
            if (value !== mode) {
              resetTotp();
              if (vault !== originalVault) setVerified(new Set());
            }
            setMode(value);
          }} verified={verified} automatic={automatic ?? null} onTotp={chooseTotp}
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
            <div className="space-y-3 border-t py-4">
              <p className="text-xs text-muted-foreground">Checks cover only the data in the export. A newer date alone cannot identify the right password.</p>
              {automatic && (hasChanges ? (
                <Label className="cursor-pointer items-start gap-2.5 leading-5 rounded-lg bg-muted p-3">
                  <Checkbox className="mt-0.5" checked={!!confirmed}
                    onCheckedChange={checked => setConfirmation(checked === true ? automatic : null)} />
                  <span>
                    I’ve verified the websites and credentials. I approve the changes shown
                    {automatic.archived.length > 0 && `, including archiving ${count(automatic.archived.length, "login")}`}
                    {automatic.removed.length > 0 && `, including removing ${count(automatic.removed.length, "login")} from the export`}.
                    {automatic.removed.some(source => source.information.length > 0) && " I accept the listed folder and favorite changes."}
                  </span>
                </Label>
              ) : (
                <p role="status">No changes to apply.</p>
              ))}
            </div>
          </>
        )}
      </div>

      <footer className="join-footer">
        <div role="status" aria-atomic="true" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
          {step === "Select" ? <>
            <strong>{main ? "1 to keep" : "Choose a main login"}</strong>
            <span>{selections.size} joining</span>
            <span>{group.entries.length - selections.size - (main ? 1 : 0)} ignored</span>
          </> : review && <>
            {(!isAutomatic || step === "Verify") && <strong>{count(review.urls.length, "URL")} to {isAutomatic ? "add" : "copy"}</strong>}
            {review.skipped.length > 0 && <span>{review.skipped.length} skipped</span>}
            {automatic ? (
              <strong className={`whitespace-pre-line ${automatic.removed.length ? "text-destructive" : ""}`}>{itemSummary}</strong>
            ) : <span>{count(review.candidates.length, "archive candidate")}</span>}
          </>}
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
      <DialogContent className="join-dialog flex flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        {snapshot && <JoinFlow group={group} vault={snapshot} close={() => setSnapshot(null)} />}
      </DialogContent>
    </Dialog>
  );
}
