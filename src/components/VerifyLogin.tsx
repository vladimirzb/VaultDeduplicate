import { useId, useMemo, type ReactNode } from "react";
import { Check, FileText } from "lucide-react";
import { CompareUrls, type UrlApproval } from "@/components/JoinUrls";
import FieldValues, { RevealButton } from "@/components/FieldValues";
import Warnings from "@/components/JoinWarnings";
import { LoginIcons, OpenInBitwardenButton } from "@/components/LoginDetails";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useReveal } from "@/components/useReveal";
import { parseItemDate } from "@/lib/openInBitwarden";
import { getFieldKey, skippedFieldsLabel, type JoinResult, type PasskeyOption } from "@/lib/vault/applyJoin";
import type { DuplicateEntry } from "@/lib/vault/findDuplicates";
import { customFieldRows, customFieldValues, itemDetails } from "@/lib/vault/itemDetails";
import { formatItemDate, passkeyWarning, type JoinSource } from "@/lib/vault/joinDuplicates";
import { summarizeJoin } from "@/lib/vault/joinSummary";

export type KeyAction = "unchanged" | "active" | "backup";
type ChangeTotp = (source: JoinSource, action: KeyAction, existing: boolean) => void;

function KeySelect({ kind, label, destination, children, action, activeReason, backupReason, reuse, onChange }: {
  kind: "TOTP" | "Passkey";
  label: string;
  destination: string;
  children?: ReactNode;
  action: KeyAction;
  activeReason?: string;
  backupReason?: string;
  reuse?: PasskeyOption["reusedBackup"];
  onChange: (action: KeyAction) => void;
}) {
  const id = useId();
  const items = {
    unchanged: kind === "Passkey" ? "Don’t copy" : "Leave unchanged",
    active: kind === "Passkey" ? "Copy for sign-in" : "Use as active TOTP",
    backup: (
      <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">
        {reuse === "existing" ? "Use existing backup on" : reuse === "shared" ? "Share backup on" : "Copy backup to"} <bdi>{destination}</bdi>
        <span className="block text-xs text-muted-foreground">(Hidden custom field)</span>
      </span>
    ),
  };
  const reasons = { unchanged: undefined, active: activeReason, backup: backupReason };
  return (
    <>
      {children && <Label htmlFor={id} className="text-[13px] leading-5">{children}</Label>}
      <Select<KeyAction> items={items} value={action} onValueChange={value => value && onChange(value)}>
        <SelectTrigger id={id} aria-label={`${kind} for ${label}`} className="w-full whitespace-normal data-[size=default]:h-auto">
          <SelectValue className="min-w-0" />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false} className="min-w-[min(18rem,90vw)]">
          {(["unchanged", "active", "backup"] as const).map(value => (
            <SelectItem key={value} value={value} disabled={!!reasons[value]}
              className="data-disabled:text-muted-foreground data-disabled:opacity-100">
              <span className="whitespace-normal">
                {items[value]}
                {reasons[value] && <span className="block text-xs">{reasons[value]}</span>}
                {value === "backup" && !backupReason &&
                  <span className="block text-xs text-muted-foreground">
                    {kind === "Passkey" ? "Hidden backups can’t sign in." : "Hidden backups can’t generate codes."}
                  </span>}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}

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
  onField: (key: string, checked: boolean) => void;
};

export function EntryDetails({ entry, kept, passkeyNumbers }: {
  entry: DuplicateEntry; kept?: boolean; passkeyNumbers: number[];
}) {
  const reveal = useReveal();
  const rows = useMemo(() => {
    const details = itemDetails(entry.item).filter(row =>
      !["Username", "Password", "TOTP", "Passkey", "Passkeys", "Custom fields"].includes(row.name)
    );
    const keys = entry.item.login?.fido2Credentials;
    if (keys?.length) {
      const values = keys.map((key, i) => ({
        label: `#${passkeyNumbers[i]} · ${formatItemDate(parseItemDate(key.creationDate))}`,
      }));
      details.push({ name: "Passkey created", values });
    }
    return details;
  }, [entry.item, passkeyNumbers]);
  if (!rows.length) return kept ? null : <OpenInBitwardenButton itemId={entry.item.id} />;
  return (
    <Accordion onValueChange={reveal.hide}>
      <AccordionItem>
        <AccordionTrigger className="max-w-full flex-none flex-wrap items-center gap-1.5 py-1 text-[13px] font-normal text-primary">
          <FileText className="size-3.5" aria-hidden="true" /> {kept ? "Kept login details" : "Entry details"}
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

function CustomFields({ source, result, onField }: Pick<ReviewProps, "result" | "onField"> & { source: JoinSource }) {
  const { main } = result.plan;
  const { entry } = source;
  const id = useId();
  const reveal = useReveal();
  const choice = result.customFields.get(source);
  const fields = customFieldValues(entry.item);
  const kept = customFieldValues(main.item);
  const rows = customFieldRows(main.item, entry.item, choice?.comparisons);
  const renames = rows.filter(row => row.status === "rename").length;
  const copying = !!choice?.count;
  const selected = choice?.comparisons.filter(field => ["new", "rename", "shared"].includes(field.status)).length ?? 0;
  const matching = rows.filter(row => row.status === "matches").length;
  const summary = [choice && !choice.blocked && (choice.skipped
    ? `${selected} of ${selected + choice.skipped} selected` : selected && `${selected} selected`),
    renames && `${renames} ${copying ? "to rename" : "same name"}`, matching && `${matching} matching`].filter(Boolean).join(" · ");
  const labels = { new: "New", matches: "Matches", rename: copying ? "Rename" : "Same name", skipped: "Skipped", unavailable: "Blocked", kept: "Kept", shared: "Shared" };

  function value(login: DuplicateEntry, index?: number, checkboxId?: string) {
    if (index === undefined) return <span className="text-muted-foreground">—</span>;
    const field = (login === main ? kept : fields)[index];
    const copyName = copying && login === entry && choice?.comparisons[index].copyName;
    const detail = copyName ? `${field.detail}\nCopy as ${copyName}` : field.detail;
    return <FieldValues values={[{ ...field, detail, id: field.id && `${login.index}-${field.id}` }]} name="Custom fields"
      entryNumber={index + 1} login={login.displayName} reveal={reveal} checkboxId={checkboxId} />;
  }

  function incoming(sourceIndex?: number) {
    if (!choice || sourceIndex === undefined) return value(entry, sourceIndex);
    const { status } = choice.comparisons[sourceIndex];
    if (status === "matches") return value(entry, sourceIndex);
    const checkboxId = `${id}-field-${sourceIndex}`;
    return (
      <div className="flex items-start gap-2">
        <Checkbox id={checkboxId} className="mt-1.5" disabled={!!choice.blocked}
          checked={!choice.blocked && status !== "skipped"}
          aria-label={`Copy custom field ${sourceIndex + 1} from ${entry.displayName}`}
          aria-describedby={id}
          onCheckedChange={checked => onField(getFieldKey(entry.index, sourceIndex), checked === true)} />
        {value(entry, sourceIndex, checkboxId)}
      </div>
    );
  }

  return (
    <section aria-label="Custom fields" className="border-t">
      <Accordion defaultValue={(choice || !fields.length) && rows.length <= 4 ? ["fields"] : []} onValueChange={reveal.hide}>
        <AccordionItem value="fields">
          <AccordionTrigger className="flex-wrap items-center gap-2">
            <LoginIcons.fields className="size-4 text-primary" aria-hidden="true" /> Custom fields
            <span className="text-xs font-normal text-muted-foreground">{summary || rows.length}</span>
            {copying && !choice?.skipped && recommended}
          </AccordionTrigger>
          <AccordionContent>
            <table aria-label="Custom field comparison" className="join-compare join-fields">
              <thead><tr>
                <th scope="col">Status</th>
                <th scope="col"><bdi>{main.displayName}</bdi></th>
                <th scope="col"><bdi>{entry.displayName}</bdi></th>
              </tr></thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i}>
                    <th scope="row">
                      <span className={row.status === "rename" || row.status === "skipped" ? "text-xs text-amber-800 dark:text-amber-300"
                        : row.status === "matches" ? "join-match inline-flex items-center gap-1 text-xs" : "text-xs"}>
                        {row.status === "matches" && <Check aria-hidden="true" className="size-3.5" />}{labels[row.status]}
                      </span>
                    </th>
                    <td>{value(main, row.keptIndex)}</td>
                    <td>{incoming(row.sourceIndex)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
      {choice && (
        <div id={id} aria-live="polite">
          {copying && renames > 0 && <p className="text-xs text-amber-800 dark:text-amber-300">
            {renames === 1 ? "Both values will be kept. The incoming field gets a numbered name."
              : "All values will be kept. Incoming fields with the same name get numbered names."}
          </p>}
          {choice.blocked ? <Warnings reasons={[choice.blocked, "No fields copied. This login stays active."]} source={source} />
            : choice.skipped ? <Warnings reasons={[skippedFieldsLabel(choice.skipped), `${entry.displayName} stays active.`]} />
            : copying && <p className="text-xs text-muted-foreground">
              Copy checked fields to <bdi>{main.displayName}</bdi>. Originals stay on <bdi>{entry.displayName}</bdi>.
            </p>}
        </div>
      )}
    </section>
  );
}

function MatchCheck() {
  return (
    <>
      <Check aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="sr-only">Matches</span>
    </>
  );
}

function MatchedValue({ children, match }: { children: ReactNode; match: boolean }) {
  return match ? (
    <span className="join-match inline-flex items-center gap-1">
      <MatchCheck />{children}
    </span>
  ) : children;
}

function CompareCredentials({ main, source }: { main: DuplicateEntry; source: JoinSource }) {
  const reveal = useReveal();
  const keptUsername = main.item.login?.username;
  const username = source.entry.item.login?.username;
  const sameUsername = !!username?.trim() && username === keptUsername;
  const keptPassword = main.item.login?.password;
  const samePassword = !!keptPassword && keptPassword === source.entry.item.login?.password;
  return (
    <>
      <tr>
        <th scope="row">Username</th>
        <td className={sameUsername ? "join-match" : undefined}><bdi>{keptUsername?.trim() ? keptUsername : "None"}</bdi></td>
        <td><MatchedValue match={sameUsername}><bdi>{username?.trim() ? username : "None"}</bdi></MatchedValue></td>
      </tr>
      <tr className="join-password">
        <th scope="row">Password</th>
        {[main, source.entry].map(entry => {
          const password = entry.item.login?.password;
          return (
            <td key={entry.index} className={samePassword ? "join-match" : undefined}>
              <div className="flex items-center gap-1">
                {samePassword && entry === source.entry && <MatchCheck />}
                {password ? <FieldValues name="Password" login={entry.displayName} reveal={reveal}
                  values={[{ id: String(entry.index), label: "••••••••", detail: password }]} /> : "None"}
              </div>
            </td>
          );
        })}
      </tr>
    </>
  );
}

function VerifyTotp({ source, result, skipped, onTotp }: Pick<ReviewProps, "result" | "onTotp"> & {
  source: JoinSource; skipped: boolean;
}) {
  const { plan, totp, totpBackups } = result;
  const mainStatus = plan.main.totpStatus;
  const eligible = plan.sources.filter(s => s.totp === "copy");
  const differentKeys = eligible.some(s => s.entry.item.login?.totp !== eligible[0].entry.item.login?.totp);
  const copying = totp?.source.totp === "copy";
  const active = totp?.source === source;
  const backup = totpBackups.find(option => option.source === source);
  const blocked = source.totp === "restricted" ? "Check the account, access, password reprompt and setup key."
    : mainStatus === "invalid" ? "The kept login has an invalid TOTP field. No TOTP keys can be transferred." : undefined;
  const activeReason = blocked ?? (source.totp === "conflict" ? "The kept login already has a different key."
    : totp && !active ? `Set ${totp.source.entry.displayName} to Leave unchanged first.` : undefined);
  const backupReason = blocked ?? (backup?.tooLong ? "This key is too long for a custom field."
    : backup ? undefined
    : mainStatus === "absent" && !copying ? "Choose an active key first."
    : active || source.totp === "identical" || (copying && source.entry.totpLabel === totp.source.entry.totpLabel)
      ? "This key is already active." : "This key is already in a hidden field.");
  const matches = source.totp === "identical";
  return (
    <>
      <tr>
        <th scope="row">TOTP</th>
        <td className={matches ? "join-match" : undefined} aria-live="polite">
          {plan.main.totpLabel}
          {copying && <>
            <span className="font-medium text-primary"> → {totp.source.entry.totpLabel}</span>
            <p className="text-xs">From <bdi>{totp.source.entry.displayName}</bdi></p>
          </>}
        </td>
        <td className="space-y-1">
          {source.totp ? (
            <KeySelect kind="TOTP" label={source.entry.displayName} action={active ? "active" : backup?.selected ? "backup" : "unchanged"}
              destination={plan.main.displayName} activeReason={activeReason} backupReason={backupReason}
              reuse={backup?.existing ? "existing" : backup?.shared ? "shared" : undefined}
              onChange={value => onTotp(source, value, !!backup?.existing)}>
              <MatchedValue match={matches}>{source.entry.totpLabel}</MatchedValue>
            </KeySelect>
          ) : "None"}
          {backup?.shared && <p className="text-xs text-muted-foreground">
            {backup.selected ? "No extra field." : "Choose Share backup to include this login in the same backup."}
          </p>}
          {skipped && <Warnings reasons={["TOTP won’t be copied. This login stays active."]} />}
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
  return typeof key.rpId === "string" && /^[a-z0-9.-]+$/i.test(key.rpId) ? key.rpId : undefined;
}

function VerifyPasskeys({ source, result, keys, onPasskeys }: Pick<ReviewProps, "result" | "onPasskeys"> & {
  source: JoinSource; keys: PasskeyOption[];
}) {
  const reveal = useReveal();
  const { main } = result.plan;
  const kept = main.item.login?.fido2Credentials ?? [];
  const incoming = source.entry.item.login?.fido2Credentials ?? [];
  const active = result.passkeys.find(key => key.action === "active");
  if (!kept.length && !incoming.length && !active) return null;
  const keptNumbers = new Set(result.keptPasskeyNumbers);
  const sourceNumbers = new Set(keys.map(key => key.number));
  const backups = keys.filter(key => key.fieldName).length;
  const name = source.entry.displayName;
  const canArchive = result.action === "archive" && result.archiveChoices.has(source);
  const originals = keys.length === 1 ? "its original passkey" : "its original passkeys";
  const keptSite = kept.length === 1 && passkeySite(kept[0]);
  const sameSite = keptSite && incoming.length === 1 && keptSite === passkeySite(incoming[0]);
  const dates = incoming.map(key => parseItemDate(key.creationDate));
  const showDates = new Set(dates).size > 1;

  function passkeyValue(entry: DuplicateEntry, index: number) {
    const isMain = entry === main;
    const credential = isMain ? kept[index] : incoming[index];
    const number = isMain ? result.keptPasskeyNumbers[index] : keys[index].number;
    const match = isMain ? sourceNumbers.has(number) : keptNumbers.has(number);
    const site = passkeySite(credential);
    const id = `${entry.index}:${index}`;
    const repeated = isMain ? keptNumbers.size < kept.length : sourceNumbers.size < keys.length;
    const description = `passkey ${number} for ${entry.displayName}` + (repeated ? `, entry ${index + 1}` : "");
    return (
      <>
        <div className="flex items-center gap-1">
          <MatchedValue match={match}>
            <span>
              {!match && <LoginIcons.passkey aria-hidden="true" className="mr-1 inline-block size-3.5 align-text-bottom" />}
              Passkey {number}{site ? ` for ${site}` : " · Unknown site"}
            </span>
          </MatchedValue>
          <RevealButton id={id} description={description} reveal={reveal} />
        </div>
        {reveal.visible.has(id) && (
          <pre role="region" tabIndex={0} aria-label={description} className="my-1 max-h-40 overflow-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap">
            {JSON.stringify(credential, null, 2)}
          </pre>
        )}
      </>
    );
  }
  return (
    <>
      <tr>
        <th scope="row">Passkey</th>
        <td className="space-y-2">
          {kept.length > 0 ? (
            <div>
              {kept.map((_, i) => <div key={i}>{passkeyValue(main, i)}</div>)}
              <p className="text-xs text-muted-foreground">Kept for sign-in</p>
            </div>
          ) : active ? (
            <div>
              <span className="font-medium text-primary">Passkey {active.number} for sign-in</span>
              <p className="text-xs">From {active.source.entry.displayName}</p>
            </div>
          ) : <div>No sign-in passkey</div>}
          {keys.length > 0 && keys.every(key => key.action === "unchanged") && (
            <p className="text-xs text-muted-foreground">No passkeys copied from {name}.</p>
          )}
          {backups > 0 && (
            <p className="text-xs text-primary">{backups} new hidden backup{backups > 1 && "s"} from {name}</p>
          )}
        </td>
        <td className="space-y-3">
          {!keys.length && "None"}
          {keys.map(({ id, label, action, activeReason, backupReason, reusedBackup }, i) => (
            <div key={id} className="space-y-1">
              {passkeyValue(source.entry, i)}
              {showDates && <p className="text-xs text-muted-foreground">{formatItemDate(dates[i])}</p>}
              <KeySelect kind="Passkey" label={sourceNumbers.size < keys.length ? `${label}, entry ${i + 1}` : label}
                destination={main.displayName} reuse={reusedBackup}
                action={action} activeReason={activeReason} backupReason={backupReason} onChange={value => onPasskeys(id, value)} />
              {action === "backup" && reusedBackup && <p className="text-xs text-muted-foreground">No extra field.</p>}
              {activeReason && backupReason && <Warnings reasons={[...new Set([activeReason, backupReason])]} />}
            </div>
          ))}
        </td>
      </tr>
      {keys.length > 0 && (
        <tr className="join-hint"><td colSpan={3}>
          <div aria-live="polite">
            {sameSite && !keptNumbers.has(keys[0].number) && !keys[0].backupReason && "Passkey records differ. "}
            {canArchive
              ? <>You can archive {name} in the next step. It keeps {originals}.</>
              : <>{name} stays active with {originals}.</>}
            {keys.some(key => key.action === "backup") && " Hidden backups can’t sign in."}
          </div>
        </td></tr>
      )}
    </>
  );
}

export default function VerifyLogin({ result, selected, onSelect, onTotp, onPasskeys, onField, ...approval }: ReviewProps) {
  const id = useId();
  const { main, sources } = result.plan;
  const source = sources.find(s => s.entry.index === selected)
    ?? sources.find(s => s.totp || s.passkeys || s.entry.item.fields?.length) ?? sources[0];
  const { entry } = source;
  const passkeys = result.passkeys.filter(key => key.source === source);
  const summary = summarizeJoin(result);
  const skipped = new Map<JoinSource, number>();
  for (const { url } of result.omittedUrls) {
    for (const login of url.sources) skipped.set(login, (skipped.get(login) ?? 0) + 1);
  }
  const selectedTotp = new Set(result.totpBackups.filter(key => key.selected).map(key => key.source));
  const selectedPasskeys = new Set(result.passkeys.filter(key => key.action !== "unchanged").map(key => key.source));
  const warnings = source.warnings.filter(reason => reason !== passkeyWarning && reason !== source.detailDifference
    && reason !== result.customFields.get(source)?.blocked);
  const coveredKeys = new Set([...selectedTotp].map(s => s.entry.totpLabel));
  if (result.totp) coveredKeys.add(result.totp.source.entry.totpLabel);
  const skipsTotp = (s: JoinSource) => (s.totp === "copy" || s.totp === "conflict") && !coveredKeys.has(s.entry.totpLabel);
  return (
    <div className="join-sources">
      <nav aria-label="Source logins">
        <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">Source logins</h3>
        {sources.map((candidate, i) => {
          const { entry: other } = candidate;
          const omitted = skipped.get(candidate);
          const totpSkipped = skipsTotp(candidate);
          const fields = result.customFields.get(candidate);
          const { transfers, reused = [], outcome } = summary.sources[i];
          const noTransfer = outcome === "archived" ? "Nothing to copy · Will be archived"
            : outcome === "removed" ? "Nothing to copy · Will be removed" : "Nothing to copy · Stays active";
          const decisions = transfers.filter(t => t.kind === "totp" || t.kind === "passkey").map(t => t.label);
          decisions.push(...reused);
          if (candidate.totp && !totpSkipped && !selectedTotp.has(candidate) && result.totp?.source !== candidate) {
            decisions.unshift(`TOTP · ${other.totpLabel}`);
          }
          if (result.totp?.source === candidate && candidate.totp === "identical") decisions.unshift("Matches active TOTP");
          const passkeys = other.item.login?.fido2Credentials?.length;
          if (passkeys && !selectedPasskeys.has(candidate)) decisions.push(passkeys > 1 ? `${passkeys} passkeys` : "Passkey");
          const total = other.item.fields?.length;
          if (total) {
            if (fields?.count) decisions.push(`Copy ${fields.count} field${fields.count === 1 ? "" : "s"}`);
            else if (!fields?.skipped && !summary.sources[i].fieldActions?.includes("shared")) decisions.push(`${total} custom field${total === 1 ? "" : "s"}`);
          }
          return (
            <Button key={other.index} variant="ghost" aria-label={`Review ${other.displayName}`}
              aria-describedby={`${id}-summary-${i}`}
              aria-pressed={source === candidate} onClick={() => onSelect(other.index)}
              className="grid h-auto w-full justify-stretch gap-0.5 px-3 py-2.5 text-left whitespace-normal aria-pressed:border-primary aria-pressed:bg-primary/10">
              <bdi className="font-semibold">{other.displayName}</bdi>
              <span id={`${id}-summary-${i}`} className="grid gap-0.5 text-xs">
                {decisions.length > 0 && <span className="text-primary">{decisions.join(" · ")}</span>}
                {totpSkipped && <span className="text-amber-800 dark:text-amber-300">
                  TOTP skipped · {other.totpLabel}
                </span>}
                {omitted ? <span className="text-amber-800 dark:text-amber-300">{omitted} URL{omitted === 1 ? "" : "s"} skipped</span>
                  : !decisions.length && !totpSkipped && !fields?.skipped && <span className="text-muted-foreground">{transfers.map(t => t.label).join(" · ") || noTransfer}</span>}
                {!!fields?.skipped && <span className="text-amber-800 dark:text-amber-300">
                  {skippedFieldsLabel(fields.skipped)}
                </span>}
                {fields?.blocked && <span className="text-amber-800 dark:text-amber-300">
                  Field copy blocked
                </span>}
              </span>
            </Button>
          );
        })}
      </nav>
      <div key={entry.index} className="min-w-0 py-4 @min-[37rem]:pl-5">
        <h3 className="mb-2.5 font-semibold">Compare logins</h3>
        <table aria-label="Compare logins" className="join-compare">
          <thead><tr>
            <th><span className="sr-only">Attribute</span></th>
            <th><span className="sr-only">Kept login · </span><bdi>{main.displayName}</bdi></th>
            <th><bdi>{entry.displayName}</bdi></th>
          </tr></thead>
          <tbody>
            <CompareCredentials main={main} source={source} />
            <CompareUrls result={result} source={source} {...approval} />
            {(source.totp || result.totp || main.totpStatus !== "absent") &&
              <VerifyTotp source={source} result={result} skipped={skipsTotp(source)} onTotp={onTotp} />}
            <VerifyPasskeys source={source} result={result} keys={passkeys} onPasskeys={onPasskeys} />
          </tbody>
        </table>
        {warnings.length > 0 && <Warnings source={source} reasons={source.passkeys ? warnings : [...warnings, "This login stays active"]} />}
        {source.detailDifference?.includes("Notes") && <p className="text-xs text-muted-foreground">Different notes copy only if archived.</p>}
        {(!!main.item.fields?.length || !!entry.item.fields?.length) &&
          <CustomFields source={source} result={result} onField={onField} />}
        <EntryDetails entry={entry} passkeyNumbers={passkeys.map(key => key.number)} />
      </div>
    </div>
  );
}
