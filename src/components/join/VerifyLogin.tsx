import { useId, useMemo } from "react";
import { Check, FileText } from "lucide-react";
import { CompareUrls, type UrlApproval } from "./JoinUrls";
import FieldValues from "@/components/shared/FieldValues";
import Warnings from "./JoinWarnings";
import { LoginIcons, OpenInBitwardenButton } from "@/components/shared/LoginDetails";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { MatchCheck, MatchedValue, VerifyPasskeys, VerifyTotp, type KeyHandlers } from "./VerifyKeys";
import { useReveal } from "@/components/shared/useReveal";
import { parseItemDate } from "@/lib/openInBitwarden";
import { getFieldKey, skippedFieldsLabel, type JoinResult } from "@/lib/vault/applyJoin";
import type { DuplicateEntry } from "@/lib/vault/findDuplicates";
import { customFieldRows, customFieldValues, itemDetails } from "@/lib/vault/itemDetails";
import { formatItemDate, passkeyWarning, type JoinSource } from "@/lib/vault/joinDuplicates";
import { summarizeJoin, type JoinSummary } from "@/lib/vault/joinSummary";

const recommended = (
  <span className="rounded bg-emerald-600/10 px-1.5 py-0.5 text-xs font-medium text-emerald-800! dark:text-emerald-300!">
    Recommended
  </span>
);

export type ReviewProps = UrlApproval & KeyHandlers & {
  result: JoinResult;
  selected?: number;
  onSelect: (index: number) => void;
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

type FieldChoice = ReturnType<JoinResult["customFields"]["get"]>;

function fieldSummary(rows: ReturnType<typeof customFieldRows>, choice: FieldChoice) {
  const renames = rows.filter(row => row.status === "rename").length;
  const copying = !!choice?.count;
  const selected = choice?.comparisons.filter(field => ["new", "rename", "shared"].includes(field.status)).length ?? 0;
  const matching = rows.filter(row => row.status === "matches").length;
  const parts = [];
  if (choice && !choice.blocked) {
    if (choice.skipped) parts.push(`${selected} of ${selected + choice.skipped} selected`);
    else if (selected) parts.push(`${selected} selected`);
  }
  if (renames) parts.push(`${renames} ${copying ? "to rename" : "same name"}`);
  if (matching) parts.push(`${matching} matching`);
  return { renames, copying, summary: parts.join(" · ") || rows.length };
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
  const { renames, copying, summary } = fieldSummary(rows, choice);
  const labels = {
    new: "New",
    matches: "Matches",
    rename: copying ? "Rename" : "Same name",
    skipped: "Skipped",
    unavailable: "Blocked",
    kept: "Kept",
    shared: "Shared",
  };

  function statusLabel(status: keyof typeof labels) {
    const warning = status === "rename" || status === "skipped";
    let className = "text-xs";
    if (warning) className = "text-xs text-amber-800 dark:text-amber-300";
    if (status === "matches") className = "join-match inline-flex items-center gap-1 text-xs";
    return (
      <span className={className}>
        {status === "matches" && <Check aria-hidden="true" className="size-3.5" />}
        {labels[status]}
      </span>
    );
  }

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

  function fieldWarnings() {
    if (!choice) return null;
    let notice;
    if (choice.blocked) {
      notice = <Warnings reasons={[choice.blocked, "No fields copied. This login stays active."]} source={source} />;
    } else if (choice.skipped) {
      notice = <Warnings reasons={[skippedFieldsLabel(choice.skipped), `${entry.displayName} stays active.`]} />;
    } else if (copying) {
      notice = (
        <p className="text-xs text-muted-foreground">
          Copy checked fields to <bdi>{main.displayName}</bdi>. Originals stay on <bdi>{entry.displayName}</bdi>.
        </p>
      );
    }

    return (
      <div id={id} aria-live="polite">
        {copying && renames > 0 && <p className="text-xs text-amber-800 dark:text-amber-300">
          {renames === 1 ? "Both values will be kept. The incoming field gets a numbered name."
            : "All values will be kept. Incoming fields with the same name get numbered names."}
        </p>}
        {notice}
      </div>
    );
  }

  return (
    <section aria-label="Custom fields" className="border-t">
      <Accordion defaultValue={(choice || !fields.length) && rows.length <= 4 ? ["fields"] : []} onValueChange={reveal.hide}>
        <AccordionItem value="fields">
          <AccordionTrigger className="flex-wrap items-center gap-2">
            <LoginIcons.fields className="size-4 text-primary" aria-hidden="true" /> Custom fields
            <span className="text-xs font-normal text-muted-foreground">{summary}</span>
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
                    <th scope="row">{statusLabel(row.status)}</th>
                    <td>{value(main, row.keptIndex)}</td>
                    <td>{incoming(row.sourceIndex)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
      {fieldWarnings()}
    </section>
  );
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

type SourceSummary = JoinSummary["sources"][number];

function fieldDecision(candidate: JoinSource, fields: FieldChoice, summary: SourceSummary) {
  const total = candidate.entry.item.fields?.length;
  if (!total) return;
  if (fields?.count) return `Copy ${fields.count} field${fields.count === 1 ? "" : "s"}`;
  if (!fields?.skipped && !summary.fieldActions?.includes("shared")) {
    return `${total} custom field${total === 1 ? "" : "s"}`;
  }
}

function transferSummary({ transfers, outcome }: SourceSummary) {
  if (transfers.length) return transfers.map(t => t.label).join(" · ");
  if (outcome === "archived") return "Nothing to copy · Will be archived";
  if (outcome === "removed") return "Nothing to copy · Will be removed";
  return "Nothing to copy · Stays active";
}

export default function VerifyLogin({ result, selected, onSelect, onTotp, onPasskeys, onField, ...approval }: ReviewProps) {
  const id = useId();
  const { main, sources } = result.plan;
  const source = sources.find(s => s.entry.index === selected)
    ?? sources.find(s => s.totp || s.passkeys || s.entry.item.fields?.length) ?? sources[0];
  const { entry } = source;
  const passkeys = result.passkeys.filter(key => key.source === source);
  const summary = summarizeJoin(result);
  const current = summary.sources[sources.indexOf(source)];
  const selectedTotp = new Set(result.totpBackups.filter(key => key.selected).map(key => key.source));
  const selectedPasskeys = new Set(result.passkeys.filter(key => key.action !== "unchanged").map(key => key.source));
  const warnings = source.warnings.filter(reason => reason !== passkeyWarning && reason !== source.detailDifference
    && reason !== result.customFields.get(source)?.blocked);

  function keyDecisions(candidate: JoinSource, { transfers, reused = [], skipped }: SourceSummary) {
    const { entry: other } = candidate;
    const active = result.totp?.source === candidate;
    const decisions = transfers.filter(t => t.kind === "totp" || t.kind === "passkey").map(t => t.label);
    decisions.push(...reused);
    if (candidate.totp && !skipped?.totp && !selectedTotp.has(candidate) && !active) {
      decisions.unshift(`TOTP · ${other.totpLabel}`);
    }
    if (active && candidate.totp === "identical") decisions.unshift("Matches active TOTP");
    const passkeys = other.item.login?.fido2Credentials?.length;
    if (passkeys && !selectedPasskeys.has(candidate)) decisions.push(passkeys > 1 ? `${passkeys} passkeys` : "Passkey");
    return decisions;
  }

  return (
    <div className="join-sources">
      <nav aria-label="Source logins">
        <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">Source logins</h3>
        {sources.map((candidate, i) => {
          const { entry: other } = candidate;
          const fields = result.customFields.get(candidate);
          const details = summary.sources[i];
          const { skipped = {} } = details;
          const decisions = keyDecisions(candidate, details);
          const field = fieldDecision(candidate, fields, details);
          if (field) decisions.push(field);
          const showTransfers = !decisions.length && !skipped.urls && !skipped.totp && !fields?.skipped;
          return (
            <Button key={other.index} variant="ghost" aria-label={`Review ${other.displayName}`}
              aria-describedby={`${id}-summary-${i}`}
              aria-pressed={source === candidate} onClick={() => onSelect(other.index)}
              className="grid h-auto w-full justify-stretch gap-0.5 px-3 py-2.5 text-left whitespace-normal aria-pressed:border-primary aria-pressed:bg-primary/10">
              <bdi className="font-semibold">{other.displayName}</bdi>
              <span id={`${id}-summary-${i}`} className="grid gap-0.5 text-xs">
                {decisions.length > 0 && <span className="text-primary">{decisions.join(" · ")}</span>}
                {skipped.totp && <span className="text-amber-800 dark:text-amber-300">{skipped.totp}</span>}
                {skipped.urls && <span className="text-amber-800 dark:text-amber-300">{skipped.urls}</span>}
                {showTransfers && <span className="text-muted-foreground">{transferSummary(details)}</span>}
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
              <VerifyTotp source={source} result={result} skipped={!!current.skipped?.totp} onTotp={onTotp} />}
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
