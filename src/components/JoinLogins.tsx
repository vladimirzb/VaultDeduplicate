import { Check, UserCheck } from "lucide-react";
import VerifyLogin, { EntryDetails, type ReviewProps } from "@/components/VerifyLogin";
import { UrlText, VerifyUrls } from "@/components/JoinUrls";
import Warnings from "@/components/JoinWarnings";
import { LoginIndicators, OpenInBitwardenButton } from "@/components/LoginDetails";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { parseHttpUrl, type DuplicateEntry } from "@/lib/vault/findDuplicates";
import { formatRevision, getMatchType, getUrls, passkeyWarning, type JoinSource } from "@/lib/vault/joinDuplicates";

const loginActions = [
  { value: "Keep", selected: "bg-primary text-primary-foreground" },
  { value: "Join", selected: "bg-primary/15 text-primary" },
  { value: "Ignore", selected: "bg-card text-foreground shadow-xs" },
] as const;
export type LoginAction = typeof loginActions[number]["value"];

export function Login({ entry, latest }: { entry: DuplicateEntry; latest: boolean }) {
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

export function SelectLogin({ entry, latest, action, warning, source, choose, showUsername }: {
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

export function VerifyAccess({ selectedGroup, isLatest, keptWarning, ...review }: ReviewProps & {
  selectedGroup?: boolean;
  isLatest: (entry: DuplicateEntry) => boolean;
  keptWarning?: string;
}) {
  const { plan, keptPasskeyNumbers } = review.result;
  const byLogin = selectedGroup || plan.main.item.fields?.length ||
    plan.sources.some(source => source.totp || source.passkeys || source.entry.item.fields?.length);
  return (
    <>
      <div className="space-y-2 border-b py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-48 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-1 text-xs font-medium text-primary">
                <UserCheck className="size-3.5" /> Keeping
              </span>
              <strong className="font-semibold">{plan.main.displayName}</strong>
              <LoginIndicators item={plan.main.item} />
            </div>
            {byLogin ? (
              <EntryDetails key={review.selected} entry={plan.main} kept passkeyNumbers={keptPasskeyNumbers} />
            ) : (
              <Accordion>
                <AccordionItem>
                  <AccordionTrigger className="max-w-full flex-none items-center gap-1 py-0 text-[13px] font-normal text-primary">
                    <span className="text-muted-foreground"><bdi>{usernameLabel(plan.main)}</bdi> ·</span> Details
                  </AccordionTrigger>
                  <AccordionContent className="space-y-2 pt-2 pb-0">
                    <div className="text-xs text-muted-foreground">Modified {formatRevision(plan.main)}</div>
                    <LoginUrls entry={plan.main} />
                    {plan.sources.map(({ entry }) => <Login key={entry.index} entry={entry} latest={isLatest(entry)} />)}
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            )}
          </div>
          <OpenInBitwardenButton itemId={plan.main.item.id} />
        </div>
        {keptWarning && <Warnings reasons={[keptWarning]} />}
      </div>
      {byLogin ? <VerifyLogin {...review} /> : (
        <VerifyUrls plan={plan} verified={review.verified} excludedUrls={review.excludedUrls} onVerify={review.onVerify} />
      )}
    </>
  );
}
