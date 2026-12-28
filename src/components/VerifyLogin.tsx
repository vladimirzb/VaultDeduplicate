import { useId, useMemo, type ReactNode } from "react";
import { Check, FileText } from "lucide-react";
import { CompareUrls, type UrlApproval } from "@/components/JoinUrls";
import FieldValues from "@/components/FieldValues";
import Warnings from "@/components/JoinWarnings";
import { LoginIcons, OpenInBitwardenButton } from "@/components/LoginDetails";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useReveal } from "@/components/useReveal";
import { parseItemDate } from "@/lib/openInBitwarden";
import { matchingPasskeys, type FieldAction, type JoinResult } from "@/lib/vault/applyJoin";
import type { DuplicateEntry } from "@/lib/vault/findDuplicates";
import { customFieldValues, itemDetails } from "@/lib/vault/itemDetails";
import { formatItemDate, passkeyWarning, type JoinSource } from "@/lib/vault/joinDuplicates";
import { summarizeJoin } from "@/lib/vault/joinSummary";

export type KeyAction = "unchanged" | "active" | "backup";
type ChangeTotp = (source: JoinSource, action: KeyAction, existing: boolean) => void;

function KeySelect({ kind, label, children, action, activeReason, backupReason, existing, onChange }: {
  kind: "TOTP" | "Passkey";
  label: string;
  children: ReactNode;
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
      <Label htmlFor={id} className="flex-wrap gap-x-1.5 gap-y-0.5 text-[13px] leading-5">{children}</Label>
      <Select<KeyAction> items={items} value={action} onValueChange={value => value && onChange(value)}>
        <SelectTrigger id={id} aria-label={`${kind} for ${label}`} className="w-full whitespace-normal data-[size=default]:h-auto">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false} className="min-w-[min(18rem,90vw)]">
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

const fieldOptions = {
  archive: "Copy only if archived",
  copy: "Copy even if kept active",
  skip: "Leave on source only",
};

const recommended = (
  <span className="rounded bg-emerald-600/10 px-1.5 py-0.5 text-xs font-medium text-emerald-800! dark:text-emerald-300!">
    Recommended
  </span>
);

type ReviewProps = UrlApproval & {
  result: JoinResult;
  selected?: number;
  onSelect: (index: number) => void;
  onTotp: ChangeTotp;
  onPasskeys: (id: string, action: KeyAction) => void;
  onFields: (index: number, action: FieldAction) => void;
};

export function EntryDetails({ entry, kept }: { entry: DuplicateEntry; kept?: boolean }) {
  const reveal = useReveal();
  const rows = useMemo(() => {
    const details = itemDetails(entry.item).filter(row =>
      (kept || row.name !== "Custom fields") && !["TOTP", "Passkey", "Passkeys"].includes(row.name)
    );
    const keys = entry.item.login?.fido2Credentials;
    if (keys?.length) {
      const values = keys.map((key, i) => ({
        label: (keys.length > 1 ? `#${i + 1} · ` : "") + formatItemDate(parseItemDate(key.creationDate)),
      }));
      details.push({ name: "Passkey created", values });
    }
    return details;
  }, [entry.item, kept]);
  return (
    <Accordion onValueChange={reveal.hide}>
      <AccordionItem>
        <AccordionTrigger className="max-w-full flex-none flex-wrap items-center gap-1.5 py-1 text-[13px] font-normal text-primary">
          {kept ? <><span className="text-muted-foreground">{entry.item.login?.username} ·</span> Kept login details</>
            : <><FileText className="size-3.5" aria-hidden="true" /> Entry details</>}
        </AccordionTrigger>
        <AccordionContent>
          <dl className="divide-y text-[13px]">
            {rows.map(row => (
              <div key={row.name} className="grid grid-cols-[30%_1fr] items-start gap-2 py-1">
                <dt className="py-1 text-muted-foreground">{row.name}</dt>
                <dd className="min-w-0 self-center [&>div]:justify-between">
                  <FieldValues values={row.values} name={row.name} login={entry.displayName} reveal={reveal} />
                </dd>
              </div>
            ))}
          </dl>
          {!kept && <OpenInBitwardenButton itemId={entry.item.id} />}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}

function CustomFields({ source, result, onFields }: Pick<ReviewProps, "result" | "onFields"> & { source: JoinSource }) {
  const { main } = result.plan;
  const { entry } = source;
  const id = useId();
  const reveal = useReveal();
  const choice = result.customFields.get(source);
  const fields = customFieldValues(entry.item);
  const kept = customFieldValues(main.item);
  const comparisons = choice?.comparisons;
  const conflicts = comparisons?.filter(c => c.status === "conflict").length;
  const added = comparisons?.filter(c => c.status === "new").length ?? 0;
  const matching = comparisons?.filter(c => c.status === "matches").length ?? fields.length;
  const summary = [conflicts && `${conflicts} conflict${conflicts === 1 ? "" : "s"}`,
    added && `${added} new`, matching && `${matching} matching`].filter(Boolean).join(" · ");
  const labels = { new: "New", matches: "Matches", conflict: "Conflict", unavailable: "Unavailable" };
  return (
    <section aria-label="Custom fields" className="border-t">
      <Accordion defaultValue={choice && fields.length <= 4 ? ["fields"] : []} onValueChange={reveal.hide}>
        <AccordionItem value="fields">
          <AccordionTrigger className="flex-wrap items-center gap-2">
            <LoginIcons.fields className="size-4 text-primary" aria-hidden="true" /> Custom fields
            <span className="text-xs font-normal text-muted-foreground">{summary || fields.length}</span>
          </AccordionTrigger>
          <AccordionContent className="divide-y text-[13px]">
            {fields.map((field, i) => {
              const { status = "matches", keptIndex } = comparisons?.[i] ?? {};
              const other = keptIndex === undefined ? undefined : kept[keptIndex];
              return (
                <div key={i} className="py-1">
                  <div className="flex flex-wrap items-center justify-between gap-x-2">
                    <FieldValues values={[field]} name="Custom fields" entryNumber={i + 1} login={entry.displayName} reveal={reveal} />
                    <span className={status === "conflict" ? "text-xs text-amber-800 dark:text-amber-300"
                      : status === "matches" ? "join-match inline-flex items-center gap-1 text-xs" : "text-xs text-muted-foreground"}>
                      {status === "matches" && <Check aria-hidden="true" className="size-3.5" />}{labels[status]}
                    </span>
                  </div>
                  {other && keptIndex !== undefined && (
                    <div className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
                      Kept login
                      <FieldValues values={[{ ...other, id: other.id && `kept-${i}-${other.id}` }]} name="Custom fields"
                        entryNumber={keptIndex + 1} login={main.displayName} reveal={reveal} />
                    </div>
                  )}
                </div>
              );
            })}
          </AccordionContent>
        </AccordionItem>
      </Accordion>
      {choice && (
        <div className="space-y-1.5">
          <Select<FieldAction> items={fieldOptions} value={choice.action} disabled={!!choice.blocked}
            onValueChange={value => value && onFields(entry.index, value)}>
            <SelectTrigger aria-label={`Custom fields for ${entry.displayName}`} aria-describedby={id}
              className="w-full whitespace-normal data-[size=default]:h-auto">
              <SelectValue className="flex-wrap gap-y-1">
                {choice.blocked ? "Copy blocked" : fieldOptions[choice.action]}
                {!choice.blocked && choice.action === "archive" && recommended}
              </SelectValue>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              {Object.entries(fieldOptions).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  <span className="flex flex-wrap items-center gap-x-2 whitespace-normal">
                    {label}{value === "archive" && recommended}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div id={id}>
            {choice.blocked ? <Warnings reasons={[choice.blocked, "No fields copied. This login stays active."]} source={source} />
              : choice.action === "skip" ? <Warnings reasons={["Fields stay on this login only. It stays active."]} />
              : <p className="text-xs text-muted-foreground">
                {choice.action === "archive" ? "Approve archiving in the next step to copy to " : "Copy to "}
                {main.displayName}. Originals stay on this login.
              </p>}
          </div>
        </div>
      )}
    </section>
  );
}

function MatchedValue({ children, match }: { children: ReactNode; match: boolean }) {
  return match ? (
    <span className="join-match inline-flex items-center gap-1">
      <Check aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="sr-only">Matches</span>{children}
    </span>
  ) : children;
}

function VerifyTotp({ source, result, keyName, keptKey, onTotp }: Pick<ReviewProps, "result" | "onTotp"> & {
  source: JoinSource; keyName: string; keptKey: string;
}) {
  const { plan, totp, totpBackups } = result;
  const mainStatus = plan.main.totpStatus;
  const eligible = plan.sources.filter(s => s.totp === "copy");
  const differentKeys = eligible.some(s => s.entry.item.login?.totp !== eligible[0].entry.item.login?.totp);
  const copying = totp?.source.totp === "copy";
  const active = totp?.source === source;
  const backup = totpBackups.find(option => option.source === source);
  const blocked = source.totp === "restricted" ? "Check the account, access, password reprompt and setup key."
    : mainStatus === "invalid" ? "The kept login has an invalid TOTP field. No keys can be transferred." : undefined;
  const activeReason = blocked ?? (source.totp === "conflict" ? "The kept login already has a different key."
    : totp && !active ? `Set ${totp.source.entry.displayName} to Leave unchanged first.` : undefined);
  const backupReason = blocked ?? (backup?.tooLong ? "This key is too long for a custom field."
    : backup ? undefined
    : mainStatus === "absent" && !copying ? "Choose an active key first."
    : active || source.totp === "identical" ? "This key is already active."
    : "This key is already active, backed up or listed above.");
  const matches = source.totp === "identical";
  return (
    <>
      <tr>
        <th scope="row">TOTP</th>
        <td className={matches ? "join-match" : undefined}>{keptKey}</td>
        <td className="space-y-1">
          {source.totp ? (
            <KeySelect kind="TOTP" label={source.entry.displayName} action={active ? "active" : backup?.selected ? "backup" : "unchanged"}
              activeReason={activeReason} backupReason={backupReason} existing={backup?.existing}
              onChange={value => onTotp(source, value, !!backup?.existing)}>
              <MatchedValue match={matches}>{keyName}</MatchedValue>
            </KeySelect>
          ) : "None"}
        </td>
      </tr>
      {source.totp && !matches && (
        <tr className="join-hint"><td colSpan={3}>
          {blocked ? <Warnings reasons={["Transfer blocked", blocked]} />
            : <p>
              {mainStatus === "configured" ? "Different key. The kept TOTP stays active."
                : differentKeys ? "Keys differ. Check which one still works before copying."
                : eligible.length > 1 ? "Shared key. Choose one source." : "Only copy a key for this account."}
              {backup?.selected && " Hidden copies can’t generate codes."}
            </p>}
          {!blocked && activeReason && backupReason && <Warnings reasons={[backupReason]} />}
          {active && copying && totpBackups.some(option => option.selected) &&
            <Warnings reasons={["Resetting the active key clears the TOTP backup choices."]} />}
        </td></tr>
      )}
    </>
  );
}

function passkeySite(key: Record<string, unknown>) {
  return typeof key.rpId === "string" && /^[a-z0-9.-]+$/i.test(key.rpId) ? key.rpId : "Unknown site";
}

function passkeySummary(entry: DuplicateEntry) {
  const keys = entry.item.login?.fido2Credentials;
  return !keys?.length ? "None" : keys.length > 1 ? `${keys.length} passkeys` : passkeySite(keys[0]);
}

function VerifyPasskeys({ source, result, onPasskeys }: Pick<ReviewProps, "result" | "onPasskeys"> & { source: JoinSource }) {
  const { main } = result.plan;
  const keys = result.passkeys.filter(key => key.source === source);
  const matches = matchingPasskeys(main.item, source.entry.item);
  const sameSite = keys.length === 1 && main.hasPasskey && passkeySummary(main) === passkeySummary(source.entry);
  return (
    <>
      <tr>
        <th scope="row">Passkey</th>
        <td className={matches ? "join-match" : undefined}>{passkeySummary(main)}</td>
        <td className="space-y-2">
          {!keys.length && "None"}
          {keys.map(({ id, label, action, activeReason, backupReason }, i) => {
            const key = source.entry.item.login!.fido2Credentials![i];
            const date = parseItemDate(key.creationDate);
            return (
              <div key={id} className="space-y-1">
                <KeySelect kind="Passkey" label={label} action={action} activeReason={activeReason}
                  backupReason={backupReason} onChange={value => onPasskeys(id, value)}>
                  <MatchedValue match={matches}>{keys.length > 1 && `${i + 1} · `}{passkeySite(key)}</MatchedValue>
                  {keys.length > 1 && date && <span className="text-xs font-normal text-muted-foreground">{formatItemDate(date)}</span>}
                </KeySelect>
                {activeReason && backupReason && <Warnings reasons={[...new Set([activeReason, backupReason])]} />}
              </div>
            );
          })}
        </td>
      </tr>
      {keys.length > 0 && (
        <tr className="join-hint"><td colSpan={3}>
          {sameSite && !matches && !keys[0].backupReason && "Passkey records differ. "}
          {main.hasPasskey ? "Existing passkey kept." : "Choose up to one for sign-in."} Hidden copies can’t sign in.
        </td></tr>
      )}
    </>
  );
}

export default function VerifyLogin({ result, selected, onSelect, onTotp, onPasskeys, onFields, ...approval }: ReviewProps) {
  const id = useId();
  const { main, sources } = result.plan;
  const source = sources.find(s => s.entry.index === selected)
    ?? sources.find(s => s.totp || s.passkeys || s.entry.item.fields?.length) ?? sources[0];
  const { entry } = source;
  const summary = summarizeJoin(result);
  const skipped = new Map<JoinSource, number>();
  for (const { url } of result.omittedUrls) {
    for (const login of url.sources) skipped.set(login, (skipped.get(login) ?? 0) + 1);
  }
  const selectedTotp = new Set(result.totpBackups.filter(key => key.selected).map(key => key.source));
  const selectedPasskeys = new Set(result.passkeys.filter(key => key.action !== "unchanged").map(key => key.source));
  const warnings = source.warnings.filter(reason => reason !== passkeyWarning && reason !== source.detailDifference
    && reason !== result.customFields.get(source)?.blocked);
  // Compare the saved setup values, without sending them to the DOM.
  const totpNames = new Map<string, string>();
  function keyName(login: DuplicateEntry) {
    const key = login.item.login?.totp;
    if (!key) return "None";
    if (login.totpStatus === "invalid") return "Invalid";
    if (!totpNames.has(key)) totpNames.set(key, `Key ${totpNames.size + 1}`);
    return totpNames.get(key)!;
  }
  const keptKey = keyName(main);
  const sourceKeys = new Map(sources.map(s => [s, keyName(s.entry)]));
  return (
    <div className="join-sources">
      <nav aria-label="Source logins">
        <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">Source logins</h3>
        {sources.map((candidate, i) => {
          const { entry: other } = candidate;
          const omitted = skipped.get(candidate);
          const fields = result.customFields.get(candidate);
          const { transfers, reused = [] } = summary.sources[i];
          const decisions = transfers.filter(t => t.kind === "totp" || t.kind === "passkey").map(t => t.label);
          decisions.push(...reused);
          if (candidate.totp && !selectedTotp.has(candidate) && result.totp?.source !== candidate) {
            decisions.unshift(`TOTP · ${sourceKeys.get(candidate)}`);
          }
          if (result.totp?.source === candidate && candidate.totp === "identical") decisions.unshift("Matches active TOTP");
          const passkeys = other.item.login?.fido2Credentials?.length;
          if (passkeys && !selectedPasskeys.has(candidate)) decisions.push(passkeys > 1 ? `${passkeys} passkeys` : "Passkey");
          const total = other.item.fields?.length;
          if (total) {
            if (!fields || fields.blocked) decisions.push(`${total} custom field${total === 1 ? "" : "s"}`);
            else if (fields.action === "skip") decisions.push("Fields stay here");
            else decisions.push(`Copy ${fields.count} field${fields.count === 1 ? "" : "s"}${fields.action === "archive" ? " if archived" : ""}`);
          }
          return (
            <Button key={other.index} variant="ghost" aria-label={`Review ${other.displayName}`}
              aria-describedby={`${id}-summary-${i}`}
              aria-pressed={source === candidate} onClick={() => onSelect(other.index)}
              className="grid h-auto w-full justify-stretch gap-0.5 px-3 py-2.5 text-left whitespace-normal aria-pressed:border-primary aria-pressed:bg-primary/10">
              <bdi className="font-semibold">{other.displayName}</bdi>
              <span id={`${id}-summary-${i}`} className="grid gap-0.5 text-xs">
                {decisions.length > 0 && <span className="text-primary">{decisions.join(" · ")}</span>}
                {omitted ? <span className="text-amber-800 dark:text-amber-300">{omitted} URL{omitted === 1 ? "" : "s"} skipped</span>
                  : !decisions.length && <span className="text-muted-foreground">{transfers.map(t => t.label).join(" · ") || "No changes"}</span>}
                {fields?.blocked && <span className="text-amber-800 dark:text-amber-300">
                  {fields.comparisons.some(c => c.status === "conflict") ? "Field conflict · Stays active" : "Field copy blocked"}
                </span>}
              </span>
            </Button>
          );
        })}
      </nav>
      <div key={entry.index} className="min-w-0 py-4 @min-[37rem]:pl-5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Compare logins</h3>
          <div className="flex flex-wrap gap-x-3 text-xs">
            {entry.item.login?.username && entry.item.login.username === main.item.login?.username &&
              <MatchedValue match>Username</MatchedValue>}
            {source.credentialsMatch && <MatchedValue match>Password</MatchedValue>}
          </div>
        </div>
        <table aria-label="Compare logins" className="join-compare">
          <thead><tr>
            <th><span className="sr-only">Attribute</span></th>
            <th>Kept login</th>
            <th><bdi>{entry.displayName}</bdi></th>
          </tr></thead>
          <tbody>
            <CompareUrls result={result} source={source} {...approval} />
            {(source.totp || main.totpStatus !== "absent") &&
              <VerifyTotp source={source} result={result} keyName={sourceKeys.get(source)!} keptKey={keptKey} onTotp={onTotp} />}
            {(source.passkeys || main.hasPasskey) && <VerifyPasskeys source={source} result={result} onPasskeys={onPasskeys} />}
          </tbody>
        </table>
        {warnings.length > 0 && <Warnings source={source} reasons={[...warnings, "This login stays active"]} />}
        {source.detailDifference?.includes("Notes") && <p className="text-xs text-muted-foreground">Different notes copy only if archived.</p>}
        <EntryDetails entry={entry} />
        {!!entry.item.fields?.length && <CustomFields source={source} result={result} onFields={onFields} />}
      </div>
    </div>
  );
}
