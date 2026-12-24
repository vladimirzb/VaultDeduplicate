import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Copy, Merge, TriangleAlert } from "lucide-react";

import { LoginIndicators, OpenInBitwardenButton } from "@/components/LoginDetails";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { useJsonImported } from "@/context/jsonImportedContext";
import type { DecryptedVault } from "@/lib/openInBitwarden";
import { prepareAutomaticJoin, type JoinResult, type TotpChoice } from "@/lib/vault/applyJoin";
import type { DuplicateEntry, DuplicateGroup } from "@/lib/vault/findDuplicates";
import {
  formatRevision, generateJoinPlan, getMatchType, getRecentItems, getRevision,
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

function Login({ entry, latest }: { entry: DuplicateEntry; latest: boolean }) {
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <strong className="font-semibold [overflow-wrap:anywhere]">{entry.item.name}</strong>
        <LoginIndicators entry={entry} latest={latest} />
      </div>
      <div className="text-xs text-muted-foreground">Modified {formatRevision(entry)}</div>
    </div>
  );
}

function Warnings({ reasons }: { reasons: string[] }) {
  if (!reasons.length) return null;
  return (
    <Alert role="note" className="border-0 bg-transparent p-0 text-amber-800 dark:text-amber-300">
      <TriangleAlert className="size-3.5" />
      <AlertDescription className="text-xs leading-5 text-inherit">{reasons.join(" · ")}</AlertDescription>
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
        <Warnings reasons={source.warnings} />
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

function VerifyTotp({ result, onChange }: {
  result: JoinResult;
  onChange: (choice?: TotpChoice) => void;
}) {
  const sources = result.plan.sources.filter(source => source.totp);
  const choices = sources.filter(source => source.totp === "copy" || source.totp === "identical");
  const multiple = choices.length > 1;
  const differentKeys = multiple && choices.some(source =>
    source.entry.item.login?.totp !== choices[0].entry.item.login?.totp);
  const options = sources.map(source => {
    const { entry, totp } = source;
    const selected = result.totp?.source === source;
    if (totp === "conflict" || totp === "restricted") {
      return (
        <p key={entry.index} className="text-xs text-muted-foreground">
          <strong>{entry.item.name}</strong> will be kept. {totp === "conflict"
            ? "The kept login already has a different TOTP. Neither key will change."
            : "TOTP cannot be copied. Check the organization, collections and setup key."}
        </p>
      );
    }
    return (
      <Label key={entry.index} className="cursor-pointer items-start py-1 leading-5 font-normal">
        {multiple ? (
          <RadioGroupItem value={entry.index} className="mt-0.5" />
        ) : (
          <Checkbox className="mt-0.5" checked={selected}
            onCheckedChange={checked => onChange(checked ? { sourceIndex: entry.index, removeSource: false } : undefined)} />
        )}
        <span>
          {totp === "copy" ? "Copy TOTP from " : "Review removal of "}
          <strong>{entry.item.name}</strong>{totp === "identical" && " (identical TOTP)"}
          {multiple && (
            <span className="block text-xs text-muted-foreground">
              Modified {formatRevision(entry)}
              {choices.some(other => other !== source && other.entry.item.name === entry.item.name) && ` · Item ${entry.index + 1}`}
            </span>
          )}
        </span>
      </Label>
    );
  });
  return (
    <section role="group" aria-label="Two-factor authentication" className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
      <h3 className="font-semibold">Two-factor authentication (TOTP)</h3>
      {differentKeys && (
        <p>Keys differ. Copy at most one. Other logins keep their keys.</p>
      )}
      {sources.some(source => source.totp === "copy") && (
        <Warnings reasons={["Only copy TOTP if both logins are for the same account. Anyone with access to the kept login will be able to generate codes."]} />
      )}
      {multiple ? (
        <RadioGroup aria-label="TOTP source" value={result.totp?.source.entry.index ?? "unchanged"}
          onValueChange={value => onChange(value === "unchanged" ? undefined : { sourceIndex: value, removeSource: false })}>
          <Label className="cursor-pointer py-1 leading-5">
            <RadioGroupItem value="unchanged" />
            Keep all TOTP settings unchanged
          </Label>
          {options}
        </RadioGroup>
      ) : options}
      {result.totp && (
        <p className="text-xs text-muted-foreground">
          {result.totp.canRemove
            ? "The source login stays unless you separately approve its removal in the next step."
            : "The source login must stay with the current selections. Review the reasons in the next step."}
        </p>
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
  onTotp: (choice?: TotpChoice) => void;
}) {
  const skipped = new Map(automatic?.omittedUrls.map(({ url, reason }) => [getUrlKey(url), reason]));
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
            <div className="mt-2 rounded-md bg-amber-500/10 p-2">
              <Warnings reasons={["Only approve destinations where it’s safe to use the main login’s credentials. Unverified flagged URLs are skipped."]} />
            </div>
          )}
          <div className="divide-y">
            <SkippedUrls skipped={plan.skipped} />
            {!plan.urlsToAdd.length && !plan.skipped.length && (
              <p className="py-4">No new URLs to transfer. Check which entries would be kept or removed in the next step.</p>
            )}
            {plan.urlsToAdd.map(url => {
              const key = getUrlKey(url);
              const needsVerification = requiresReview(url);
              const pending = needsVerification && !verified.has(key);
              const omitted = skipped.get(key);
              return (
                <section key={key} className="space-y-1.5 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <UrlDetails url={url} />
                    <span className={`text-xs font-medium ${pending || omitted
                      ? "text-amber-800 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-300"}`}>
                      {pending ? "Skipped unless verified" : omitted ? "Skipped" : mode === "manual" ? "Ready to copy" : "To add"}
                    </span>
                  </div>
                  <Warnings reasons={url.warnings} />
                  {!pending && omitted && <Warnings reasons={[omitted]} />}
                  {needsVerification && (
                    <Label className="cursor-pointer items-start py-1 text-xs leading-5">
                      <Checkbox className="mt-0.5" checked={verified.has(key)}
                        onCheckedChange={checked => onVerify(key, checked === true)} />
                      I’ve checked this destination and its match rule.
                      <span className="sr-only">{url.uri}</span>
                    </Label>
                  )}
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
                <Warnings reasons={["Check attachments and recent edits in Bitwarden before deleting any login."]} />
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

type Review = ReturnType<typeof prepareManualReview>;

function ReviewChanges({ plan, review, automatic, latest }: {
  plan: JoinPlan; review: Review; automatic: boolean; latest: Set<number>;
}) {
  const [message, setMessage] = useState("");
  const { urls, skipped, candidates, retained } = review;

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Copied to clipboard.");
    } catch {
      setMessage("Unable to access the clipboard. Copy the URL manually.");
    }
  }

  return (
    <div className="join-review divide-y">
      <section>
        <h3>{automatic ? "URLs to add" : "URLs to copy"} · {urls.length}</h3>
        {!automatic && urls.length > 0 && (
          <p>Add each URL separately in Bitwarden and set the match rule shown below.</p>
        )}
        {urls.map(url => (
          <div key={getUrlKey(url)} className="flex items-center justify-between gap-3">
            <UrlDetails url={url} />
            {!automatic && <Button size="sm" variant="outline" onClick={() => copy(url.uri)}><Copy /> Copy</Button>}
          </div>
        ))}
        {!automatic && urls.length > 1 && (
          <Button variant="outline" size="sm" onClick={() => copy(urls.map(url => url.uri).join("\n"))}>
            <Copy /> Copy {skipped.length ? "available" : "all"} URLs
          </Button>
        )}
        {message && <p role="status">{message}</p>}
        <SkippedUrls skipped={skipped} />
      </section>

      <section>
        <h3 className={candidates.length ? "text-destructive" : ""}>
          {automatic ? "Remove from local copy" : "Removal candidates"} · {candidates.length}
        </h3>
        {!automatic && candidates.length > 0 && (
          <Warnings reasons={["Save and test the main login in Bitwarden. Before deleting any source, check it for attachments and changes made since the export. Encrypted JSON excludes attachment files."]} />
        )}
        {candidates.map(({ entry, information }) => (
          <div key={entry.index} className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <Login entry={entry} latest={latest.has(entry.index)} />
              <OpenInBitwardenButton itemId={entry.item.id} />
            </div>
            {information.length > 0 && (
              <p className="text-xs">{information.join(" · ")}. The main login keeps its folder and favorite settings.</p>
            )}
          </div>
        ))}
      </section>

      {retained.length > 0 && (
        <section>
          <h3>{automatic ? "Preserved items" : "Keep for review"} · {retained.length}</h3>
          {retained.map(({ source: { entry, information }, reasons }) => (
            <div key={entry.index} className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <Login entry={entry} latest={latest.has(entry.index)} />
                <OpenInBitwardenButton itemId={entry.item.id} />
              </div>
              <Warnings reasons={reasons} />
              {information.length > 0 && <p className="text-xs">{information.join(" · ")}</p>}
            </div>
          ))}
        </section>
      )}

      {plan.ignored.length > 0 && (
        <section>
          <h3>Ignored · {plan.ignored.length}</h3>
          <p className="[overflow-wrap:anywhere]">{plan.ignored.map(entry => entry.item.name).join(", ")}</p>
        </section>
      )}
    </div>
  );
}

function JoinFlow({ group, vault, close }: {
  group: DuplicateGroup; vault: DecryptedVault; close: () => void;
}) {
  const { decryptedVault, originalVault, applyVaultChanges } = useJsonImported();
  const [step, setStep] = useState<Step>("Select");
  const [mode, setMode] = useState<Mode>("automatic");
  const [main, setMain] = useState<DuplicateEntry>();
  const [selections, setSelections] = useState<Selections>(new Map());
  const [verified, setVerified] = useState(new Set<string>());
  const [totpChoice, setTotpChoice] = useState<TotpChoice>();
  const [confirmation, setConfirmation] = useState<JoinResult | null>(null);
  const latest = useMemo(() => getRecentItems(group), [group]);
  const isLatest = (entry: DuplicateEntry) => latest.size < group.entries.length && latest.has(entry.index);
  const current = vault === decryptedVault && group.entries.every(entry => vault.items[entry.index] === entry.item);
  const selecting = step === "Select";
  const isAutomatic = mode === "automatic" && !selecting;

  // The preview, final totals and applied snapshot must all come from the same plan.
  const { plan, selectedSources, review, automatic, error } = useMemo(() => {
    if (!current) return { error: "The vault changed. Close this dialog and start again." };
    if (!main || !selections.size) return {};
    const input = Array.from(selections, ([entryIndex, urls]) => ({ entryIndex, uriIndexes: [...urls] }));
    try {
      if (isAutomatic) {
        const result = prepareAutomaticJoin(vault, group, main.index, input, verified, totpChoice);
        return {
          plan: result.plan,
          automatic: result,
          review: {
            urls: result.addedUrls, skipped: result.omittedUrls,
            candidates: result.removed, retained: result.retained,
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
  }, [current, vault, group, main, selections, verified, selecting, isAutomatic, totpChoice]);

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

  function back() {
    setConfirmation(null);
    if (step === "Confirm") {
      if (totpChoice) setTotpChoice({ ...totpChoice, removeSource: false });
      setStep("Verify");
    } else {
      setTotpChoice(undefined);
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
                    <strong className="font-semibold">{main.item.name}</strong>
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
              setTotpChoice(undefined);
              if (vault !== originalVault) setVerified(new Set());
            }
            setMode(value);
          }} verified={verified} automatic={automatic ?? null} onTotp={setTotpChoice}
            onVerify={(key, checked) => setVerified(updateSet(verified, key, checked))} />
        )}
        {step === "Confirm" && plan && review && (
          <>
            {automatic?.totp && totpChoice && (
              <section className="space-y-2 border-b py-4 [overflow-wrap:anywhere]">
                <h3 className="font-semibold">Two-factor authentication (TOTP)</h3>
                <p>{automatic.totp.source.totp === "copy"
                  ? <>Copy TOTP from <strong>{automatic.totp.source.entry.item.name}</strong> to <strong>{plan.main.item.name}</strong>.</>
                  : <>Both logins already have the same TOTP setup key.</>}</p>
                {automatic.totp.canRemove ? (
                  <Label className="items-start leading-5 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
                    <Checkbox className="mt-0.5" checked={totpChoice.removeSource}
                      onCheckedChange={checked => {
                        setConfirmation(null);
                        setTotpChoice({ ...totpChoice, removeSource: checked === true });
                      }} />
                    <span>
                      <strong className="text-destructive">Remove {automatic.totp.source.entry.item.name} from the local copy.</strong>
                      {" "}This deletes the source login and its copy of the TOTP key. I’ve verified that the key belongs to {plan.main.item.name}.
                    </span>
                  </Label>
                ) : <p className="text-muted-foreground">The source must stay. See Preserved items for details.</p>}
              </section>
            )}
            <ReviewChanges plan={plan} review={review} automatic={isAutomatic} latest={latest} />
            <div className="space-y-3 border-t py-4">
              <p className="text-xs text-muted-foreground">Checks cover only the data in the export. A newer date alone cannot identify the right password.</p>
              {automatic && (hasChanges ? (
                <Label className="cursor-pointer items-start gap-2.5 leading-5 rounded-lg bg-muted p-3">
                  <Checkbox className="mt-0.5" checked={!!confirmed}
                    onCheckedChange={checked => setConfirmation(checked === true ? automatic : null)} />
                  I’ve verified the websites and retained credentials, reviewed the removals and accepted any loss of listed source metadata.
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
            <strong>{count(review.urls.length, "URL")} to {isAutomatic ? "add" : "copy"}</strong>
            {review.skipped.length > 0 && <span>{review.skipped.length} skipped</span>}
            {automatic ? <>
              {automatic.totp?.source.totp === "copy" && <strong>Copy TOTP</strong>}
              <span>{count(review.candidates.length, "item")} to remove</span>
              <strong>{count(automatic.newVault.items.length, "item")} remaining</strong>
            </> : <span>{count(review.candidates.length, "removal candidate")}</span>}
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
