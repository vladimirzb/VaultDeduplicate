import { useId, type ReactNode } from "react";
import { Check } from "lucide-react";
import { RevealButton } from "@/components/shared/FieldValues";
import Warnings from "./JoinWarnings";
import { LoginIcons } from "@/components/shared/LoginDetails";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useReveal } from "@/components/shared/useReveal";
import { parseItemDate } from "@/lib/openInBitwarden";
import type { JoinResult, PasskeyOption } from "@/lib/vault/applyJoin";
import type { DuplicateEntry } from "@/lib/vault/findDuplicates";
import { formatItemDate, type JoinSource } from "@/lib/vault/joinDuplicates";

export type KeyAction = "unchanged" | "active" | "backup";
export type KeyHandlers = {
  onTotp: (source: JoinSource, action: KeyAction, existing: boolean) => void;
  onPasskeys: (id: string, action: KeyAction) => void;
};

const backupLabels = {
  existing: "Use existing backup on",
  shared: "Share backup on",
  new: "Copy backup to",
};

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
        {backupLabels[reuse ?? "new"]} <bdi>{destination}</bdi>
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

export function MatchCheck() {
  return (
    <>
      <Check aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="sr-only">Matches</span>
    </>
  );
}

export function MatchedValue({ children, match }: { children: ReactNode; match: boolean }) {
  return match ? (
    <span className="join-match inline-flex items-center gap-1">
      <MatchCheck />{children}
    </span>
  ) : children;
}

function totpAdvice({ main, sources }: JoinResult["plan"]) {
  if (main.totpStatus === "configured") return "Different key. The kept TOTP stays active.";
  const eligible = sources.filter(s => s.totp === "copy");
  const differentKeys = eligible.some(s => s.entry.item.login?.totp !== eligible[0].entry.item.login?.totp);
  if (differentKeys) return "Keys differ. Check which one still works before copying.";
  return eligible.length > 1 ? "Shared key. Choose one source." : "Only copy a key for this account.";
}

function totpActiveReason(source: JoinSource, result: JoinResult) {
  if (source.totp === "conflict") return "The kept login already has a different key.";
  const active = result.totp?.source;
  if (active && active !== source) return `Set ${active.entry.displayName} to Leave unchanged first.`;
}

function totpBackupReason(source: JoinSource, result: JoinResult, backup?: JoinResult["totpBackups"][number]) {
  if (backup?.tooLong) return "This key is too long for a custom field.";
  if (backup) return;
  const active = result.totp?.source;
  const copying = active?.totp === "copy";
  if (result.plan.main.totpStatus === "absent" && !copying) return "Choose an active key first.";
  if (source === active || source.totp === "identical" || (copying && source.entry.totpLabel === active.entry.totpLabel)) {
    return "This key is already active.";
  }
  return "This key is already in a hidden field.";
}

function totpOptions(source: JoinSource, result: JoinResult) {
  const backup = result.totpBackups.find(option => option.source === source);
  let blocked;
  if (source.totp === "restricted") {
    blocked = "Check the account, access, password reprompt and setup key.";
  } else if (result.plan.main.totpStatus === "invalid") {
    blocked = "The kept login has an invalid TOTP field. No TOTP keys can be transferred.";
  }
  const activeReason = blocked ?? totpActiveReason(source, result);
  const backupReason = blocked ?? totpBackupReason(source, result, backup);

  let action: KeyAction = "unchanged";
  if (result.totp?.source === source) action = "active";
  else if (backup?.selected) action = "backup";
  return { action, backup, blocked, activeReason, backupReason };
}

export function VerifyTotp({ source, result, skipped, onTotp }: Pick<KeyHandlers, "onTotp"> & {
  source: JoinSource; result: JoinResult; skipped: boolean;
}) {
  const { plan, totp, totpBackups } = result;
  const { action, backup, blocked, activeReason, backupReason } = totpOptions(source, result);
  const copying = totp?.source.totp === "copy";
  const matches = source.totp === "identical";
  let reuse: PasskeyOption["reusedBackup"];
  if (backup?.existing) reuse = "existing";
  else if (backup?.shared) reuse = "shared";

  function hint() {
    if (!source.totp || matches) return null;
    return (
      <tr className="join-hint"><td colSpan={3}>
        {blocked ? <Warnings reasons={["Transfer blocked", blocked]} />
          : <p>
            {totpAdvice(plan)}
            {backup?.selected && " Hidden copies can’t generate codes."}
          </p>}
        {!blocked && activeReason && backupReason && <Warnings reasons={[backupReason]} />}
        {action === "active" && copying && totpBackups.some(option => option.selected) &&
          <Warnings reasons={["Resetting the active key clears the TOTP backup choices."]} />}
      </td></tr>
    );
  }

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
            <KeySelect kind="TOTP" label={source.entry.displayName} action={action}
              destination={plan.main.displayName} activeReason={activeReason} backupReason={backupReason}
              reuse={reuse}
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
      {hint()}
    </>
  );
}

function passkeySite(key: Record<string, unknown>) {
  return typeof key.rpId === "string" && /^[a-z0-9.-]+$/i.test(key.rpId) ? key.rpId : undefined;
}

export function VerifyPasskeys({ source, result, keys, onPasskeys }: Pick<KeyHandlers, "onPasskeys"> & {
  source: JoinSource; result: JoinResult; keys: PasskeyOption[];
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
  const dates = incoming.map(key => parseItemDate(key.creationDate));
  const showDates = new Set(dates).size > 1;

  function hint() {
    if (!keys.length) return null;
    const canArchive = result.action === "archive" && result.archiveChoices.has(source);
    const originals = keys.length === 1 ? "its original passkey" : "its original passkeys";
    const keptSite = kept.length === 1 && passkeySite(kept[0]);
    const sameSite = keptSite && incoming.length === 1 && keptSite === passkeySite(incoming[0]);
    return (
      <tr className="join-hint"><td colSpan={3}>
        <div aria-live="polite">
          {sameSite && !keptNumbers.has(keys[0].number) && !keys[0].backupReason && "Passkey records differ. "}
          {canArchive
            ? <>You can archive {name} in the next step. It keeps {originals}.</>
            : <>{name} stays active with {originals}.</>}
          {keys.some(key => key.action === "backup") && " Hidden backups can’t sign in."}
        </div>
      </td></tr>
    );
  }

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

  function signInPasskeys() {
    if (kept.length > 0) {
      return (
        <div>
          {kept.map((_, i) => <div key={i}>{passkeyValue(main, i)}</div>)}
          <p className="text-xs text-muted-foreground">Kept for sign-in</p>
        </div>
      );
    }
    if (!active) return <div>No sign-in passkey</div>;
    return (
      <div>
        <span className="font-medium text-primary">Passkey {active.number} for sign-in</span>
        <p className="text-xs">From {active.source.entry.displayName}</p>
      </div>
    );
  }

  return (
    <>
      <tr>
        <th scope="row">Passkey</th>
        <td className="space-y-2">
          {signInPasskeys()}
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
      {hint()}
    </>
  );
}
