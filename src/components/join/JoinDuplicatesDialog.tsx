import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Merge } from "lucide-react";

import { SelectLogin, VerifyAccess, type LoginAction } from "./JoinLogins";
import ReviewChanges, { count } from "./JoinReview";
import type { KeyAction } from "./VerifyKeys";
import Warnings from "./JoinWarnings";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { useJsonImported } from "@/context/jsonImportedContext";
import type { DecryptedVault } from "@/lib/openInBitwarden";
import {
  prepareAutomaticJoin, withdrawArchiveApproval,
  type DuplicateAction, type JoinResult, type PasskeyChoice, type TotpChoice,
} from "@/lib/vault/applyJoin";
import { selectedLoginGroup, type DuplicateEntry, type DuplicateGroup } from "@/lib/vault/findDuplicates";
import { summarizeJoin } from "@/lib/vault/joinSummary";
import { compactLoginName, countVaultItems, describeItemChange } from "@/lib/vault/vaultState";
import { generateJoinPlan, getRecentItems, getRevision, getUrls, type JoinSource } from "@/lib/vault/joinDuplicates";

const steps = ["Select", "Verify", "Confirm"] as const;
type Step = typeof steps[number];
const titles = { Select: "Choose logins to join", Verify: "Verify access", Confirm: "Confirm local join" };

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

function revisionWarning(main: DuplicateEntry | undefined, latest: Set<number>) {
  if (!main) return;
  if (getRevision(main) === null) return "The main login’s modification date is unknown.";
  if (latest.size > 0 && !latest.has(main.index)) return "Another login is newer. Check which credentials to keep.";
}

function StepHeader({ step }: { step: Step }) {
  const title = titles[step];
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [title]);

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

function useJoinFlow(group: DuplicateGroup, vault: DecryptedVault, close: () => void) {
  const { decryptedVault, currentCounts, applyVaultChanges } = useJsonImported();
  const [step, setStep] = useState<Step>("Select");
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
  const current = vault === decryptedVault && group.entries.every(entry => vault.items[entry.index] === entry.item);
  const selecting = step === "Select";
  const confirming = step === "Confirm";

  // The preview, final totals and applied snapshot must all come from the same plan.
  const { selectedSources, result, itemSummary, error } = useMemo(() => {
    if (!current) return { error: "The vault changed. Close this dialog and start again." };
    if (!main || !selections.size) return {};
    try {
      const input = Array.from(selections, entry => ({
        entryIndex: entry.index, uriIndexes: getUrls(entry.item).map(url => url.index),
      }));
      if (selecting) {
        const plan = generateJoinPlan(group, main.index, input);
        return { selectedSources: new Map(plan.sources.map(source => [source.entry, source])) };
      }
      const result = prepareAutomaticJoin(vault, group, {
        mainIndex: main.index, selections: input, verifiedUrls: verified,
        action, excludedUrls, totp: totpChoice, backupSources, passkeys, excludedFields, archiveApprovals,
      });
      return { result, itemSummary: describeItemChange(currentCounts, countVaultItems(result.newVault)) };
    } catch {
      return { error: "Unable to prepare this join. Review your selection." };
    }
  }, [current, vault, currentCounts, group, main, selections, verified, excludedUrls, selecting, action, totpChoice,
    backupSources, passkeys, excludedFields, archiveApprovals]);

  function selectedAction(entry: DuplicateEntry): LoginAction {
    if (entry === main) return "Keep";
    return selections.has(entry) ? "Join" : "Ignore";
  }

  function choose(entry: DuplicateEntry, action: LoginAction) {
    if (action === "Keep") setMain(entry);
    else if (entry === main) setMain(undefined);
    setSelections(updateSet(selections, entry, action === "Join"));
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
      setReviewSource(undefined);
      setTotpChoice(undefined);
      setBackupSources(new Map());
      setPasskeys(new Map());
      setArchiveApprovals(new Set());
      setVerified(new Set());
      setExcludedUrls(new Set());
      setExcludedFields(new Set());
      setStep("Select");
    }
  }

  const summary = useMemo(() => confirming && result ? summarizeJoin(result) : undefined, [confirming, result]);
  const hasChanges = result && result.newVault !== result.expectedVault;

  function verifyUrl(key: string, checked: boolean) {
    setVerified(updateSet(verified, key, checked));
    setExcludedUrls(updateSet(excludedUrls, key, !checked));
  }

  function approve(source: JoinSource, approved: boolean) {
    if (!result) return;
    setRemovalReview(null);
    const index = source.entry.index;
    if (result.totp?.canArchiveOrRemove && source === result.totp.source) {
      setTotpChoice({ sourceIndex: index, approvedAction: approved && action !== "keep" ? action : undefined });
    } else {
      setArchiveApprovals(approved ? new Set(archiveApprovals).add(index)
        : withdrawArchiveApproval(result, archiveApprovals, index));
    }
  }

  function apply() {
    if (!confirming || !hasChanges || !result || !summary) return;
    if (!current || decryptedVault !== result.expectedVault) return;
    if (result.removed.length > 0 && removalReview !== result) return;

    applyVaultChanges(result, summary);
    close();
  }

  return {
    step, setStep, back, current, error,
    main, selectedSources, selectedAction, choose, joining: selections.size,
    access: {
      selected: reviewSource, onSelect: setReviewSource,
      verified, excludedUrls, onVerify: verifyUrl,
      onTotp: chooseTotp, onPasskeys: choosePasskey,
      onField: (key: string, checked: boolean) => setExcludedFields(updateSet(excludedFields, key, !checked)),
    },
    result, summary, itemSummary, hasChanges,
    changeAction, approve, removalReview, setRemovalReview, apply,
  };
}

function JoinFlow({ group, vault, close }: {
  group: DuplicateGroup; vault: DecryptedVault; close: () => void;
}) {
  const join = useJoinFlow(group, vault, close);
  const { step, main, selectedSources, joining, result, summary } = join;
  const latest = useMemo(() => getRecentItems(group), [group]);
  const isLatest = (entry: DuplicateEntry) => latest.size < group.entries.length && latest.has(entry.index);
  const keptWarning = revisionWarning(main, latest);

  function status() {
    if (step === "Select") {
      return (
        <span className="[overflow-wrap:anywhere]">
          {main && <>Keeping <strong><bdi>{compactLoginName(main.displayName)}</bdi></strong> · </>}
          {joining} joining · {group.entries.length - joining - (main ? 1 : 0)} ignored
        </span>
      );
    }
    if (!result) return null;
    if (step === "Confirm") {
      return (
        <div className="space-y-1">
          <strong className={`whitespace-pre-line ${result.removed.length ? "text-destructive" : ""}`}>{join.itemSummary}</strong>
          <p className="text-muted-foreground">Local copy only · Undo available</p>
        </div>
      );
    }
    const backups = [...result.totpBackups, ...result.passkeys].filter(option => option.fieldName).length;
    return (
      <>
        <span className="sr-only">
          {count(result.addedUrls.length, "URL")} to add.
          {result.omittedUrls.length > 0 && ` ${result.omittedUrls.length} skipped.`}
          {(result.totp || result.plan.main.totpStatus === "configured") && " 1 active TOTP key."}
          {result.passkeys.some(key => key.action === "active") && " 1 active passkey to copy."}
        </span>
        {backups > 0 && <span>{count(backups, "hidden field")} to add · Review original logins next</span>}
      </>
    );
  }

  function primaryAction() {
    if (step === "Select") {
      return <Button disabled={!selectedSources} onClick={() => join.setStep("Verify")}>Review join <ArrowRight /></Button>;
    }
    if (step === "Verify") {
      return <Button disabled={!result} onClick={() => join.setStep("Confirm")}>Review changes <ArrowRight /></Button>;
    }
    if (!result?.removed.length) {
      return (
        <Button disabled={!join.hasChanges || !join.current} onClick={join.apply}>
          {result?.archived.length ? `Join and archive ${count(result.archived.length, "login")}` : "Apply local join"}
        </Button>
      );
    }
    const removals = summary?.sources.filter(source => source.outcome === "removed");
    return (
      <Dialog open={join.removalReview === result} onOpenChange={open => join.setRemovalReview(open ? result : null)}>
        <DialogTrigger render={<Button variant="destructive" />}>Review removal</DialogTrigger>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Remove {count(result.removed.length, "login")} from the export?</DialogTitle>
            <DialogDescription>
              The new export will exclude these entire logins. The original file stays unchanged. Keep it as a backup.
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-2 [overflow-wrap:anywhere]">
            {result.removed.map((source, index) => (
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
            <Button variant="destructive" onClick={join.apply}>Join and remove {count(result.removed.length, "login")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <>
      <StepHeader step={step} />
      <div key={step} className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 [overflow-wrap:anywhere] sm:px-6">
        {join.error && <p role="alert" className="py-4 text-destructive">{join.error}</p>}
        {join.current && step === "Select" && (
          <div className="divide-y">
            <p className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3 text-muted-foreground">
              <bdi>{group.username || "Selected logins"}</bdi>
              <span className="text-[13px]">Keep one login and join at least one other.</span>
            </p>
            {group.entries.map(entry => (
              <SelectLogin key={entry.index} entry={entry} latest={isLatest(entry)} showUsername={!group.username}
                action={join.selectedAction(entry)}
                warning={entry === main ? keptWarning : undefined} source={selectedSources?.get(entry)}
                choose={action => join.choose(entry, action)} />
            ))}
          </div>
        )}
        {step === "Verify" && result && (
          <VerifyAccess selectedGroup={group.selected} isLatest={isLatest} keptWarning={keptWarning}
            result={result} {...join.access} />
        )}
        {result && summary && (
          <>
            {keptWarning && <div className="pt-3"><Warnings reasons={[keptWarning]} /></div>}
            <ReviewChanges result={result} summary={summary} latest={latest}
              onActionChange={join.changeAction} onApprove={join.approve} />
            {!join.hasChanges && <p className="pb-3" role="status">No changes to apply.</p>}
          </>
        )}
      </div>

      <footer className="join-footer">
        <div role="status" aria-atomic="true" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
          {status()}
        </div>
        <div className="flex items-center justify-end gap-2">
          {step === "Select"
            ? <Button variant="outline" onClick={close}>Cancel</Button>
            : <Button variant="outline" onClick={join.back}><ArrowLeft /> Back</Button>}
          {primaryAction()}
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
