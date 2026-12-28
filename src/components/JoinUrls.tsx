import { useId, type ReactNode } from "react";
import { Check, Link2 } from "lucide-react";
import { RevealButton } from "@/components/FieldValues";
import Warnings from "@/components/JoinWarnings";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useReveal } from "@/components/useReveal";
import type { JoinResult } from "@/lib/vault/applyJoin";
import { maskUrlCredentials } from "@/lib/vault/urlDisplay";
import {
  expandedAutofillWarning, getMatchType, getUrlKey, getUrls, matchesUrl, passkeyWarning, requiresReview, urlOmission,
  type JoinPlan, type JoinSource, type JoinUri, type JoinUrl,
} from "@/lib/vault/joinDuplicates";

export function UrlText({ uri, children, checkboxId, reveal: shared }: {
  uri: string; children?: ReactNode; checkboxId?: string; reveal?: ReturnType<typeof useReveal>;
}) {
  const local = useReveal();
  const reveal = shared ?? local;
  const masked = maskUrlCredentials(uri);
  const address = reveal.visible.has(uri) ? uri : masked ?? uri;
  const details = <><span className="select-text break-all">{address}</span>{children}</>;
  const text = checkboxId
    ? <Label htmlFor={checkboxId} className="block cursor-pointer text-[length:inherit] leading-5 font-normal">{details}</Label>
    : details;
  if (!masked) return text;
  return (
    <span className="flex items-start gap-1">
      <span className="min-w-0">{text}</span>
      <RevealButton id={uri} description={`URL credentials for ${masked}`} reveal={reveal} />
    </span>
  );
}

export function UrlDetails({ url, showTotp, checkboxId, reveal }: {
  url: JoinUrl; showTotp?: boolean; checkboxId?: string; reveal?: ReturnType<typeof useReveal>;
}) {
  return (
    <div className="min-w-0 font-medium">
      <UrlText uri={url.uri.trim() ? url.uri : "Empty URL"} checkboxId={checkboxId} reveal={reveal}>
        <span className="mt-1 block text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">
          {url.sharedNumber && `Shared URL ${url.sharedNumber} · `}{getMatchType(url.match)} · {Array.from(url.sources, ({ entry, totp }) =>
            showTotp && totp ? `${entry.displayName} (TOTP)` : entry.displayName
          ).join(", ")}
        </span>
      </UrlText>
    </div>
  );
}

export function SkippedUrls({ skipped }: { skipped: JoinPlan["skipped"] }) {
  return skipped.map(({ url, reason }, index) => (
    <div key={index + getUrlKey(url)} className="space-y-1 py-2">
      <UrlDetails url={url} />
      <Warnings reasons={["Skipped", reason]} />
    </div>
  ));
}

export type UrlApproval = {
  verified: ReadonlySet<string>;
  excludedUrls: ReadonlySet<string>;
  onVerify: (key: string, checked: boolean) => void;
};

function Destination({ url, verified, excludedUrls, onVerify, inline, warnings }: UrlApproval & {
  url: JoinUrl; inline?: boolean; warnings: string[];
}) {
  const checkboxId = useId();
  const checked = !urlOmission(url, verified, excludedUrls);
  const address = maskUrlCredentials(url.uri) ?? url.uri;
  const skipped = !checked && <span className="text-xs font-medium text-amber-800 dark:text-amber-300">Skipped</span>;
  return (
    <div className={inline ? "flex items-start gap-2" : "flex items-start gap-2.5 py-3.5 last:pb-0"}>
      <Checkbox id={checkboxId} className="mt-0.5" checked={checked}
        aria-label={requiresReview(url)
          ? `I’ve checked this destination and its match rule. ${address} · ${getMatchType(url.match)}`
          : `Include ${address} with ${getMatchType(url.match)} matching`}
        onCheckedChange={value => onVerify(getUrlKey(url), value === true)} />
      <div className="min-w-0 flex-1 space-y-1">
        {inline ? (
          <UrlText uri={url.uri} checkboxId={checkboxId}>
            <span className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground">
              <span>{getMatchType(url.match)}</span>
              {skipped}
            </span>
            {url.sources.size > 1 && <span className="block text-xs text-muted-foreground">
              Shared by {url.sources.size} logins · One approval
            </span>}
          </UrlText>
        ) : <UrlDetails url={url} showTotp checkboxId={checkboxId} />}
        <Warnings reasons={warnings} />
      </div>
      {!inline && skipped}
    </div>
  );
}

export function VerifyUrls({ plan, ...approval }: UrlApproval & { plan: JoinPlan }) {
  const urlWarnings = (url: JoinUrl) =>
    url.warnings.filter(reason => reason !== "Contains TOTP" && reason !== expandedAutofillWarning);
  const sharedWarnings = plan.urlsToAdd.length > 1
    ? urlWarnings(plan.urlsToAdd[0]).filter(reason => plan.urlsToAdd.every(url => url.warnings.includes(reason)))
    : [];
  return (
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
        {plan.urlsToAdd.map(url => (
          <Destination key={getUrlKey(url)} url={url} {...approval}
            warnings={urlWarnings(url).filter(reason => !sharedWarnings.includes(reason))} />
        ))}
      </div>
    </section>
  );
}

function Address({ url, matches, source }: { url: JoinUri; matches: boolean; source?: boolean }) {
  return (
    <div className={matches ? "join-match" : undefined}>
      <div><UrlText uri={url.uri} /></div>
      <span className={matches ? "inline-flex items-center gap-1 text-xs" : "text-xs text-muted-foreground"}>
        {getMatchType(url.match)}
        {matches && source && <><Check aria-hidden="true" className="size-3.5" /><span className="sr-only">Matches</span></>}
      </span>
    </div>
  );
}

export function CompareUrls({ result, source, ...approval }: UrlApproval & { result: JoinResult; source: JoinSource }) {
  const { plan } = result;
  const kept = getUrls(plan.main.item);
  const incoming = getUrls(source.entry.item);
  const skipped = plan.skipped.filter(({ url }) => url.sources.has(source));
  if (!kept.length && !incoming.length && !skipped.length) return null;
  const proposals = new Map(plan.urlsToAdd.filter(url => url.sources.has(source)).map(url => [getUrlKey(url), url]));
  const omitted = new Map(skipped.map(({ url, reason }) => [getUrlKey(url), reason]));
  // One choice per address and rule, even if several records use it.
  const records = new Map<string, { url: JoinUri; matches: boolean }>();
  for (const url of incoming) {
    const key = getUrlKey(url);
    const matches = records.get(key)?.matches !== false && kept.some(other => matchesUrl(url, other.record));
    records.set(key, { url, matches });
  }
  return (
    <tr>
      <th scope="row" aria-label="URLs">URLs<span className="block text-xs font-normal text-muted-foreground">Autofill</span></th>
      <td className="space-y-2">
        {!kept.length && "—"}
        {kept.map(url => (
          <Address key={url.index} url={url} matches={!!records.get(getUrlKey(url))?.matches && incoming.some(other => matchesUrl(other, url.record))} />
        ))}
      </td>
      <td className="space-y-2">
        {!incoming.length && !skipped.length && "—"}
        <SkippedUrls skipped={skipped.filter(({ url }) => !records.has(getUrlKey(url)))} />
        {Array.from(records, ([key, { url, matches }]) => {
          const candidate = proposals.get(key);
          const reason = omitted.get(key);
          if (candidate) {
            const warnings = candidate.warnings.filter(warning =>
              !source.warnings.includes(warning) && !(source.totp && warning === "Contains TOTP")
              && !(source.passkeys && warning === passkeyWarning));
            return <Destination key={key} url={candidate} {...approval} inline warnings={warnings} />;
          }
          return (
            <div key={key}>
              <Address url={url} matches={matches} source />
              {reason && <Warnings reasons={["Skipped", reason]} />}
            </div>
          );
        })}
      </td>
    </tr>
  );
}
