import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Copy, Link2, LockKeyhole, Merge, ShieldCheck, UserCheck } from "lucide-react";

import VerifyLogin, { EntryDetails, type KeyAction } from "@/components/VerifyLogin";
import { SkippedUrls, UrlDetails, UrlText, VerifyUrls } from "@/components/JoinUrls";
import JoinPreview from "@/components/JoinPreview";
import Warnings from "@/components/JoinWarnings";
import { LoginIndicators, OpenInBitwardenButton } from "@/components/LoginDetails";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useReveal } from "@/components/useReveal";
import { useJsonImported } from "@/context/jsonImportedContext";
import type { DecryptedVault } from "@/lib/openInBitwarden";
import { prepareAutomaticJoin, withdrawArchiveApproval, type DuplicateAction, type JoinResult, type PasskeyChoice, type TotpChoice } from "@/lib/vault/applyJoin";
import { parseHttpUrl, selectedLoginGroup, type DuplicateEntry, type DuplicateGroup } from "@/lib/vault/findDuplicates";
import { summarizeJoin, type JoinSummary } from "@/lib/vault/joinSummary";
import { maskUrlCredentials } from "@/lib/vault/urlDisplay";
import { compactLoginName, countVaultItems, describeItemChange } from "@/lib/vault/vaultState";
import {
  formatRevision, generateJoinPlan, getMatchType, getRecentItems, getRevision,
  getUrlKey, getUrls, passkeyWarning, prepareManualReview, type JoinPlan, type JoinSource,
} from "@/lib/vault/joinDuplicates";

const steps = ["Select", "Verify", "Confirm"] as const;
const loginActions = [
  { value: "Keep", selected: "bg-primary text-primary-foreground" },
  { value: "Join", selected: "bg-primary/15 text-primary" },
  { value: "Ignore", selected: "bg-card text-foreground shadow-xs" },
] as const;
type LoginAction = typeof loginActions[number]["value"];
type Step = typeof steps[number];
type Mode = "manual" | "automatic";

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

function LoginUrls({ entry, collapsed }: { entry: DuplicateEntry; collapsed?: boolean }) {
  const urls = getUrls(entry.item);
  if (!urls.length) return <p className="text-xs text-muted-foreground">No supported URLs</p>;
  const list = urls.map(url => (
    <div key={url.index} className="select-text break-all py-1 text-[13px] leading-5">
      <UrlText uri={url.uri}> <span className="text-muted-foreground">· {getMatchType(url.match)}</span></UrlText>
    </div>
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

function usernameLabel(entry: DuplicateEntry) {
  const username = entry.item.login?.username;
  return username?.trim() ? username : "No username";
}

function SelectLogin({ entry, latest, action, warning, source, choose, showUsername }: {
  entry: DuplicateEntry;
  latest: boolean;
  showUsername: boolean;
  action: LoginAction;
  warning?: string;
  source?: JoinSource;
  choose: (action: LoginAction) => void;
}) {
  const warnings = source?.warnings.filter(reason => reason !== passkeyWarning && reason !== source.detailDifference) ?? [];
  return (
    <section aria-label={entry.displayName} className="space-y-1.5 py-3.5">
      <div className="grid items-center gap-2 @min-[36rem]:grid-cols-[minmax(0,1fr)_auto] @min-[36rem]:gap-6">
        <div className="min-w-0 space-y-1.5">
          <Login entry={entry} latest={latest} />
          {showUsername && <p className="text-muted-foreground"><bdi>{usernameLabel(entry)}</bdi></p>}
          <LoginUrls entry={entry} collapsed />
        </div>
        <RadioGroup aria-label={`Action for ${entry.displayName}`} value={action} onValueChange={choose}
          className="grid-cols-3 gap-0.5 rounded-lg bg-muted p-1 @min-[36rem]:w-56">
          {loginActions.map(({ value, selected }) => (
            <Label key={value} className={`relative h-7 justify-center gap-1 rounded-md text-[13px] has-focus-visible:ring-2 has-focus-visible:ring-ring ${
              action === value ? selected : "text-muted-foreground hover:text-foreground"
            }`}>
              <RadioGroupItem value={value} aria-label={`${value} ${entry.displayName}`}
                className="absolute inset-0 size-full cursor-pointer opacity-0 after:hidden" />
              {action === value && <Check className="size-3.5" aria-hidden="true" />}
              {value}
            </Label>
          ))}
        </RadioGroup>
      </div>
      {warning && <Warnings reasons={[warning]} />}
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
    </section>
  );
}

type Review = ReturnType<typeof prepareManualReview>;

const duplicateActions = {
  archive: "Archive duplicates",
  keep: "Keep duplicates active",
  remove: "Remove duplicates from export",
};

function ReviewChanges({ plan, review, automatic, summary, latest, onActionChange, onApprove }: {
  plan: JoinPlan;
  review: Review;
  automatic?: JoinResult;
  summary?: JoinSummary;
  latest: Set<number>;
  onActionChange: (action: DuplicateAction) => void;
  onApprove: (source: JoinSource, approved: boolean) => void;
}) {
  const [message, setMessage] = useState("");
  const { urls, skipped, candidates, retained } = review;
  const reveal = useReveal();
  const sensitive = !automatic ? urls.filter(url => maskUrlCredentials(url.uri)) : [];
  const hidden = sensitive.some(url => !reveal.visible.has(url.uri));
  const active = automatic?.totp?.source;
  const action = automatic?.action;
  const removing = action === "remove";
  const showActions = automatic && (action !== "archive" || candidates.length > 0 ||
    automatic.totp?.canArchiveOrRemove || automatic.archiveChoices.size > 0);
  const kept = retained.length === 1 ? retained[0].source.entry.displayName
    : !automatic && retained.length === 2 && !candidates.length ? "both logins"
    : count(retained.length, "login");
  const backups = automatic?.totpBackups.filter(option => option.selected) ?? [];
  const passkeys = automatic?.passkeys ?? [];
  const activePasskey = passkeys.find(key => key.action === "active");
  const fields = [...backups, ...passkeys].filter(key => key.fieldName);
  const totpSources = new Map(backups.map(option => [option.source, option]));
  const passkeyBackups = new Map<JoinSource, { count: number; added: number }>();
  for (const key of passkeys) {
    if (key.action !== "backup") continue;
    const summary = passkeyBackups.get(key.source) ?? { count: 0, added: 0 };
    summary.count++;
    if (key.fieldName) summary.added++;
    passkeyBackups.set(key.source, summary);
  }
  const showKey = plan.main.totpStatus !== "absent" || plan.sources.some(source => source.totp);
  const copies = automatic ? [...automatic.customFields].filter(([, fields]) => fields.count > 0) : [];
  const manualCheck = "Save and test the main login in Bitwarden, even if it’s newer. Check for attachments and changes made since the export. Attachment files are excluded.";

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
      {automatic && summary && (
        <>
          {showActions && (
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
                {removing ? "Removal excludes the entire source login from the new export. Keep your original backup."
                  : action === "keep" ? "All sources stay active and can appear in future duplicate scans."
                  : "Archived logins keep their keys. Future scans skip them. A paid plan is required."}
              </p>
            </div>
          )}
          <SkippedUrls skipped={skipped} />
          <JoinPreview result={automatic} summary={summary} onApprove={onApprove} />
        </>
      )}
      {!automatic && (
        <section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3>{urls.length ? "Copy each URL and set its match rule" : "No URLs to copy"}</h3>
            {urls.length > 1 && (
              <Button variant="outline" disabled={hidden} onClick={() => copy(urls.map(url => url.uri).join("\n"))}>
                <Copy /> Copy {skipped.length ? "available" : "all"} URLs
              </Button>
            )}
          </div>
          {sensitive.length > 0 && <Warnings reasons={[
            "Copying includes embedded credentials. Clipboard history may retain them.",
            ...(hidden ? ["Reveal each protected URL before copying it."] : []),
          ]} />}
          <div className="divide-y">
            {urls.map(url => {
              const masked = maskUrlCredentials(url.uri);
              return (
                <div key={getUrlKey(url)} className="flex items-center justify-between gap-3 py-3">
                  <UrlDetails url={url} reveal={reveal} />
                  <Button variant="outline" disabled={!!masked && !reveal.visible.has(url.uri)}
                    onClick={() => copy(url.uri)} aria-label={`Copy ${masked ?? url.uri}`}><Copy /> Copy</Button>
                </div>
              );
            })}
          </div>
          {message && <p role="status">{message}</p>}
          <SkippedUrls skipped={skipped} />
        </section>
      )}

      {!automatic && candidates.length > 0 && (
        <section className="border-t">
          <h3>Archive candidates · {candidates.length}</h3>
          <Warnings reasons={[`${manualCheck} Archive requires a paid plan.`]} />
          {candidates.map(source => (
            <div key={source.entry.index} className="space-y-1 pt-1">
              <strong>{source.entry.displayName}</strong>
              <OpenInBitwardenButton itemId={source.entry.item.id} />
              {source.information.length > 0 && (
                <p className="text-xs">{source.information.join(" · ")}. The main login keeps its folder and favorite settings.</p>
              )}
            </div>
          ))}
        </section>
      )}

      {!automatic && retained.length > 0 && (
        <Alert role="note" className={`border-0 p-3 ${retained.some(item => item.reasons.length)
          ? "bg-amber-500/10 text-amber-800 dark:text-amber-300" : "bg-muted"}`}>
          <ShieldCheck className="size-4" aria-hidden="true" />
          <div className="space-y-1">
            <h3 className="text-sm">Keep {kept} active</h3>
            {retained.map(({ source, reasons }) => (
              <div key={source.entry.index} className="text-xs leading-5">
                {retained.length > 1 && <strong>{source.entry.displayName}{reasons.length > 0 && " · "}</strong>}
                <Warnings inline reasons={reasons} source={source} />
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
        {summary?.sources.some(source => source.transfers.length) && (
          <span className="mr-auto inline-flex items-center gap-2 text-xs text-muted-foreground">
            {fields.length > 0 ? <><LockKeyhole className="size-4 text-primary" /> Backups use hidden fields</>
              : <><ArrowRight className="size-4 text-primary" /> Data to copy</>}
          </span>
        )}
        {automatic && urls.length > 0 && (
          <AccordionItem value="urls">
            <AccordionTrigger className="items-center gap-2 text-xs text-muted-foreground">
              <Link2 className="size-4" /> {count(urls.length, "URL")}
            </AccordionTrigger>
            <AccordionContent className="space-y-2">
              {urls.map(url => <UrlDetails key={getUrlKey(url)} url={url} />)}
            </AccordionContent>
          </AccordionItem>
        )}
        {automatic && (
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
                    <p className="mt-1 text-xs">Hidden backups can’t sign in or generate codes.</p>
                  </dd>
                </>}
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
            {automatic && <OpenInBitwardenButton itemId={plan.main.item.id} />}
            {plan.sources.map(({ entry, information }) => (
              <div key={entry.index}>
                <Login entry={entry} latest={latest.has(entry.index)} />
                {automatic && <OpenInBitwardenButton itemId={entry.item.id} />}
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
  const [selections, setSelections] = useState(() => new Set<DuplicateEntry>(group.selected ? group.entries : []));
  const [verified, setVerified] = useState(new Set<string>());
  const [excludedUrls, setExcludedUrls] = useState(new Set<string>());
  const [action, setAction] = useState<DuplicateAction>("archive");
  const [totpChoice, setTotpChoice] = useState<TotpChoice>();
  const [backupSources, setBackupSources] = useState(new Map<number, string | null>());
  const [passkeys, setPasskeys] = useState(new Map<string, PasskeyChoice>());
  const [reviewSource, setReviewSource] = useState<number>();
  const [excludedFields, setExcludedFields] = useState(new Set<string>());
  const [archiveApprovals, setArchiveApprovals] = useState(new Set<number>());
  const [removalReview, setRemovalReview] = useState<JoinResult | null>(null);
  const latest = useMemo(() => getRecentItems(group), [group]);
  const isLatest = (entry: DuplicateEntry) => latest.size < group.entries.length && latest.has(entry.index);
  const current = vault === decryptedVault && group.entries.every(entry => vault.items[entry.index] === entry.item);
  const selecting = step === "Select";
  const isAutomatic = mode === "automatic" && !selecting;

  // The preview, final totals and applied snapshot must all come from the same plan.
  const { plan, selectedSources, review, automatic, itemSummary, error } = useMemo(() => {
    if (!current) return { error: "The vault changed. Close this dialog and start again." };
    if (!main || !selections.size) return {};
    try {
      const input = Array.from(selections, entry => ({
        entryIndex: entry.index, uriIndexes: getUrls(entry.item).map(url => url.index),
      }));
      if (isAutomatic) {
        const result = prepareAutomaticJoin(vault, group, main.index, input, verified, {
          action, excludedUrls, totp: totpChoice, backupSources, passkeys, excludedFields, archiveApprovals,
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
      return { plan, review: prepareManualReview(plan, verified, excludedUrls) };
    } catch {
      return { error: "Unable to prepare this join. Review your selection." };
    }
  }, [current, vault, currentCounts, group, main, selections, verified, excludedUrls, selecting, isAutomatic, action, totpChoice,
    backupSources, passkeys, excludedFields, archiveApprovals]);

  function choose(entry: DuplicateEntry, action: LoginAction) {
    if (action === "Keep") setMain(entry);
    else if (entry === main) setMain(undefined);
    setSelections(updateSet(selections, entry, action === "Join"));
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
    setReviewSource(undefined);
    setTotpChoice(undefined);
    setBackupSources(new Map());
    setPasskeys(new Map());
    setArchiveApprovals(new Set());
  }

  function changeAction(next: DuplicateAction) {
    setRemovalReview(null);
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
      setExcludedUrls(new Set());
      setExcludedFields(new Set());
      setStep("Select");
    }
  }

  const summary = useMemo(() => step === "Confirm" && automatic ? summarizeJoin(automatic) : undefined, [step, automatic]);
  const removals = summary?.sources.filter(source => source.outcome === "removed");
  const hasChanges = automatic && automatic.newVault !== automatic.expectedVault;
  const confirming = step === "Confirm" && isAutomatic;
  function verifyUrl(key: string, checked: boolean) {
    setVerified(updateSet(verified, key, checked));
    setExcludedUrls(updateSet(excludedUrls, key, !checked));
  }
  const urlApproval = { verified, excludedUrls, onVerify: verifyUrl };
  const byLogin = step === "Verify" && automatic && (group.selected || automatic.plan.main.item.fields?.length ||
    automatic.plan.sources.some(source => source.totp || source.passkeys || source.entry.item.fields?.length));

  function apply() {
    if (!confirming || !hasChanges || !current || !automatic || !summary ||
        decryptedVault !== automatic.expectedVault || (automatic.removed.length && removalReview !== automatic)) return;
    applyVaultChanges(automatic, summary);
    close();
  }

  const title = selecting ? "Choose logins to join"
    : step === "Verify" ? "Verify access"
    : isAutomatic ? "Confirm local join" : "Review manual join";
  const kept = plan?.main ?? main;
  const keptWarning = !kept ? undefined
    : getRevision(kept) === null ? "The main login’s modification date is unknown."
    : latest.size > 0 && !latest.has(kept.index) ? "Another login is newer. Check which credentials to keep." : undefined;
  const backups = automatic ? [...automatic.totpBackups, ...automatic.passkeys].filter(option => option.fieldName).length : 0;

  return (
    <>
      <StepHeader step={step} title={title} />
      <div key={title} className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 [overflow-wrap:anywhere] sm:px-6">
        {error && <p role="alert" className="py-4 text-destructive">{error}</p>}
        {current && selecting && (
          <div className="divide-y">
            <p className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3 text-muted-foreground">
              <bdi>{group.username || "Selected logins"}</bdi>
              <span className="text-[13px]">Keep one login and join at least one other.</span>
            </p>
            {group.entries.map(entry => (
              <SelectLogin key={entry.index} entry={entry} latest={isLatest(entry)} showUsername={!group.username}
                action={entry === main ? "Keep" : selections.has(entry) ? "Join" : "Ignore"}
                warning={entry === main ? keptWarning : undefined} source={selectedSources?.get(entry)}
                choose={action => choose(entry, action)} />
            ))}
          </div>
        )}
        {current && !selecting && kept && (
          <div className={confirming ? "space-y-2 pt-3 empty:hidden" : "space-y-2 border-b py-4"}>
            {!confirming && (
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-48 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-1 text-xs font-medium text-primary">
                      {step === "Confirm" ? "Edit in Bitwarden" : <><UserCheck className="size-3.5" /> Keeping</>}
                    </span>
                    <strong className="font-semibold">{kept.displayName}</strong>
                    <LoginIndicators item={kept.item} />
                  </div>
                  {byLogin && automatic ? (
                    <EntryDetails key={reviewSource} entry={automatic.plan.main} kept passkeyNumbers={automatic.keptPasskeyNumbers} />
                  ) : step === "Verify" && plan ? (
                    <Accordion>
                      <AccordionItem>
                        <AccordionTrigger className="max-w-full flex-none items-center gap-1 py-0 text-[13px] font-normal text-primary">
                          <span className="text-muted-foreground"><bdi>{usernameLabel(kept)}</bdi> ·</span> Details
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
                      <bdi>{usernameLabel(kept)}</bdi>{step === "Confirm" && !isAutomatic && " · Your local copy stays unchanged."}
                    </div>
                  )}
                </div>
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
                  <OpenInBitwardenButton itemId={kept.item.id} />
                </div>
              </div>
            )}
            {keptWarning && <Warnings reasons={[keptWarning]} />}
            {main && plan && plan.main.item !== main.item && (
              <Warnings reasons={["Manual review uses the main login from the original export. Local changes have not been applied to Bitwarden."]} />
            )}
          </div>
        )}
        {step === "Verify" && plan && (
          <div className="join-verify">
            {byLogin && automatic ? (
              <VerifyLogin result={automatic} selected={reviewSource} onSelect={setReviewSource}
                {...urlApproval}
                onTotp={chooseTotp} onPasskeys={choosePasskey}
                onField={(key, checked) => setExcludedFields(updateSet(excludedFields, key, !checked))} />
            ) : <VerifyUrls plan={plan} {...urlApproval} />}
            {!automatic && (
              <section className="space-y-3">
                <h3>Manual checklist</h3>
                <p className="text-[13px] leading-5 text-muted-foreground">Copy approved URLs and match rules in Bitwarden. Passkeys and TOTP keys stay on their original logins.</p>
                <Warnings reasons={["Check attachments and recent edits before archiving or deleting a login."]} />
              </section>
            )}
          </div>
        )}
        {step === "Confirm" && plan && review && (
          <>
            <ReviewChanges plan={plan} review={review} automatic={automatic} summary={summary} latest={latest}
              onActionChange={changeAction}
              onApprove={(source, approved) => {
                if (!automatic) return;
                setRemovalReview(null);
                const index = source.entry.index;
                if (automatic.totp?.canArchiveOrRemove && source === automatic.totp.source) {
                  setTotpChoice({ sourceIndex: index, approvedAction: approved && action !== "keep" ? action : undefined });
                } else {
                  setArchiveApprovals(approved ? new Set(archiveApprovals).add(index)
                    : withdrawArchiveApproval(automatic, archiveApprovals, index));
                }
              }} />
            {automatic && !hasChanges && <p className="pb-3" role="status">No changes to apply.</p>}
          </>
        )}
      </div>

      <footer className="join-footer">
        <div role="status" aria-atomic="true" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
          {selecting && (
            <span className="[overflow-wrap:anywhere]">
              {main && <>Keeping <strong><bdi>{compactLoginName(main.displayName)}</bdi></strong> · </>}
              {selections.size} joining · {group.entries.length - selections.size - (main ? 1 : 0)} ignored
            </span>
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
            <div className="space-y-1">
              <strong className={`whitespace-pre-line ${automatic.removed.length ? "text-destructive" : ""}`}>{itemSummary}</strong>
              <p className="text-muted-foreground">Local copy only · Undo available</p>
            </div>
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
          {step === "Confirm" && !isAutomatic && <Button onClick={close}>Done</Button>}
          {confirming && (automatic?.removed.length ? (
            <Dialog open={removalReview === automatic} onOpenChange={open => setRemovalReview(open ? automatic : null)}>
              <DialogTrigger render={<Button variant="destructive" />}>Review removal</DialogTrigger>
              <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" showCloseButton={false}>
                <DialogHeader>
                  <DialogTitle>Remove {count(automatic.removed.length, "login")} from the export?</DialogTitle>
                  <DialogDescription>
                    The new export will exclude these entire logins. The original file stays unchanged. Keep it as a backup.
                  </DialogDescription>
                </DialogHeader>
                <ul className="space-y-2 [overflow-wrap:anywhere]">
                  {automatic.removed.map((source, index) => (
                    <li key={source.entry.index}>
                      <bdi className="font-semibold">{source.entry.displayName}</bdi>
                      {removals?.[index].reused?.map(label => <p key={label}>{label}</p>)}
                      {source.totp && <p>This login’s copy of the TOTP key will be removed.</p>}
                      {source.information.length > 0 && (
                        <p>{source.information.join(" · ")}. The main login keeps its folder and favorite settings.</p>
                      )}
                    </li>
                  ))}
                </ul>
                <DialogFooter>
                  <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
                  <Button variant="destructive" onClick={apply}>Join and remove {count(automatic.removed.length, "login")}</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          ) : (
            <Button disabled={!hasChanges || !current} onClick={apply}>
              {automatic?.archived.length ? `Join and archive ${count(automatic.archived.length, "login")}` : "Apply local join"}
            </Button>
          ))}
        </div>
      </footer>
    </>
  );
}

export default function JoinDuplicatesDialog(props: { group: DuplicateGroup } | { indexes: ReadonlySet<number> }) {
  const { decryptedVault, originals } = useJsonImported();
  const [snapshot, setSnapshot] = useState<{ vault: DecryptedVault; group: DuplicateGroup } | null>(null);
  const disabled = "indexes" in props && props.indexes.size < 2;

  function changeOpen(open: boolean) {
    if (!open || !decryptedVault || disabled) return setSnapshot(null);
    const group = "group" in props ? props.group : selectedLoginGroup(decryptedVault, [...props.indexes], originals);
    setSnapshot({ vault: decryptedVault, group });
  }

  return (
    <Dialog open={snapshot !== null} onOpenChange={changeOpen}>
      <DialogTrigger disabled={disabled} render={<Button size="sm" />}>
        <Merge /> {"indexes" in props ? "Join selected" : "Join"}
      </DialogTrigger>
      <DialogContent className="join-dialog flex flex-col gap-0 overflow-hidden p-0">
        {snapshot && <JoinFlow {...snapshot} close={() => setSnapshot(null)} />}
      </DialogContent>
    </Dialog>
  );
}
