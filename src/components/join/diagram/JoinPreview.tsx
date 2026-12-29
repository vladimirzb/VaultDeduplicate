import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Mounted } from "@mermaid-js/mermaid-base";
import { Archive, Check, FileText, Link2, ShieldCheck, Trash2, UserCheck } from "lucide-react";
import { LoginIcons } from "@/components/shared/LoginDetails";
import JoinFieldDetails from "./JoinFieldDetails";
import Warnings from "../JoinWarnings";
import { Button } from "@/components/ui/button";
import type { JoinResult } from "@/lib/vault/applyJoin";
import { passkeyWarning, type JoinSource } from "@/lib/vault/joinDuplicates";
import type { JoinSummary } from "@/lib/vault/joinSummary";

const groupSize = 4;
const icons = { ...LoginIcons, url: Link2, notes: FileText };

function JoinMap({ start, main, sources, urlCount, children }: {
  start: number;
  main: JoinResult["plan"]["main"];
  sources: JoinSummary["sources"];
  urlCount: number;
  children: ReactNode;
}) {
  const graph = useRef<HTMLDivElement>(null);
  const chart = useRef<Mounted | null>(null);
  const [renderer, setRenderer] = useState<typeof import("./renderJoinDiagram")>();
  const moved = sources.filter(source => source.outcome !== "active");
  const removed = moved[0]?.outcome === "removed";
  const Icon = removed ? Trash2 : Archive;
  const label = removed ? "Remove from export" : "Archive";

  useLayoutEffect(() => {
    // The cards remain usable in their stacked layout if Mermaid cannot load.
    import("./renderJoinDiagram").then(setRenderer, () => {});
    return () => {
      chart.current?.destroy();
      chart.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (!renderer) return;
    const { joinPreviewSource, mountJoinPreview } = renderer;
    const map = graph.current!;
    const host = map.querySelector<HTMLElement>(".join-diagram")!;
    let previous: string | undefined;
    let cancelled = false;
    const observer = new ResizeObserver(draw);
    function fallback() {
      if (cancelled) return;
      observer.disconnect();
      chart.current?.destroy();
      chart.current = null;
      map.removeAttribute("data-layout");
      host.replaceChildren();
    }
    function draw() {
      try {
        const code = joinPreviewSource(map, sources);
        if (!code || code === previous) return;
        previous = code;
        if (chart.current) {
          void chart.current.update(code).catch(fallback);
        } else {
          chart.current = mountJoinPreview(host, code, start);
          void chart.current.ready.catch(fallback);
        }
      } catch {
        fallback();
      }
    }
    map.toggleAttribute("data-layout", true);
    for (const node of map.querySelectorAll("[data-node], .join-transfers")) observer.observe(node);
    draw();
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [renderer, sources, start]);

  return (
    <div ref={graph} className="join-map">
      <div className="join-diagram" aria-hidden="true" />
      {children}
      <div data-node="kept" className="join-kept rounded-xl border border-primary bg-secondary px-2 py-4 text-center">
        <UserCheck className="mx-auto mb-1.5 size-5 text-primary" aria-hidden="true" />
        <p className="text-xs font-medium text-primary">Kept login</p>
        <bdi className="block py-0.5 text-sm font-semibold">{main.displayName}</bdi>
        <bdi className="text-xs text-muted-foreground">{main.item.login?.username}</bdi>
        {urlCount > 0 && <p className="mt-1 text-xs text-primary">{urlCount} URL{urlCount === 1 ? "" : "s"} to add</p>}
        {main.totpStatus === "invalid" && <p className="text-xs text-amber-800 dark:text-amber-300">Invalid TOTP</p>}
      </div>
      {moved.length > 0 && (
        <div role="group" aria-label={label} data-node={removed ? "removal" : "archive"}
          className={`join-originals space-y-2 rounded-xl border border-dashed px-2 py-3 text-center text-xs ${removed
            ? "border-destructive bg-destructive/5 text-destructive" : "border-primary bg-primary/5 text-primary"}`}>
          <strong className="flex flex-wrap items-center justify-center gap-1"><Icon className="size-4" />{label} · {moved.length}</strong>
          <ul className="space-y-1 font-medium text-foreground">
            {moved.map(({ name }, index) => <li key={index}><bdi>{name}</bdi></li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

type SourceCard = JoinSummary["sources"][number];

function SourceChoice({ name, approved, removing, onChange }: {
  name: string; approved: boolean; removing: boolean; onChange: (value: boolean) => void;
}) {
  const action = removing ? "Remove" : "Archive";
  const approvedVariant = removing ? "destructive" : "default";
  return (
    <div className="mx-auto flex w-fit max-w-full flex-wrap justify-center gap-0.5 rounded-lg border bg-muted p-0.5">
      <Button variant={approved ? "ghost" : "outline"} size="xs" aria-pressed={!approved} className="px-3 transition-colors aria-pressed:px-1"
        aria-label={`Keep ${name} active`} onClick={() => approved && onChange(false)}>
        {!approved && <Check aria-hidden="true" />} Keep active
      </Button>
      <Button variant={approved ? approvedVariant : "ghost"} size="xs"
        className="px-3 transition-colors aria-pressed:px-1"
        aria-pressed={approved} aria-label={`${action} ${name}`}
        onClick={() => !approved && onChange(true)}>
        {approved && <Check aria-hidden="true" />} {action}
      </Button>
    </div>
  );
}

function SourceStatus({ outcome, reasons, source }: {
  outcome: SourceCard["outcome"];
  reasons: string[];
  source: JoinSource;
}) {
  if (outcome === "archived") {
    return (
      <p className="flex items-center justify-center gap-1.5 text-muted-foreground">
        <Archive className="size-3.5" />Will be archived
      </p>
    );
  }
  if (outcome === "removed") {
    return (
      <p className="flex items-center justify-center gap-1.5 text-destructive">
        <Trash2 className="size-3.5" />Will be removed
      </p>
    );
  }
  return (
    <div className={reasons.length ? "text-amber-800 dark:text-amber-300" : "text-muted-foreground"}>
      <p className="flex items-center justify-center gap-1 font-medium">
        {reasons.length > 0 && <ShieldCheck className="size-3.5" />}Stays active
      </p>
      <Warnings inline reasons={reasons} source={source} />
    </div>
  );
}

function SourceNotes({ source, card, result, main, choice }: {
  source: JoinSource; card: SourceCard; result: JoinResult; main: string; choice: boolean;
}) {
  const copyNotes = result.action === "archive" && result.archiveChoices.get(source)?.notes;
  return (
    <>
      {copyNotes && <p>{card.outcome === "active"
        ? `If archived, copy notes to ${main}.`
        : "The archive keeps the original notes."}</p>}
      {result.totp?.source === source && source.totp === "identical" && !card.removal &&
        <p>The kept login already has this TOTP key.</p>}
      {result.action === "remove" && choice && <p className="text-destructive">Removal deletes this login’s copy of the TOTP key from the export.</p>}
      {source.information.length > 0 && <p>{source.information.join(" · ")}. The main login keeps its folder and favorite settings.</p>}
    </>
  );
}

function Transfers({ card }: { card: SourceCard }) {
  const { name, transfers, removal, reused } = card;
  return (
    <>
      {removal && removal.omitted.length > 0 && <p className="text-destructive">Excluded with login · {removal.omitted.join(", ")}</p>}
      {removal && removal.matched.length > 0 && <p>Already on kept login · {removal.matched.join(", ")}</p>}
      {reused?.map(text => <p key={text} className="text-muted-foreground">{text}</p>)}
      {!transfers.length && !reused && <p className="text-muted-foreground">Nothing copied</p>}
      {transfers.length > 0 && (
        <div className="join-transfers" role="group" aria-label={`Data to copy from ${name}`}>
          <p aria-hidden="true" className="text-xs text-muted-foreground">To kept login</p>
          {transfers.map(({ kind, label }) => {
            const Icon = icons[kind];
            return (
              <span key={label} className="flex items-center gap-1.5">
                <Icon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                {label === "URL" ? "1 URL" : label}
              </span>
            );
          })}
        </div>
      )}
    </>
  );
}

export default function JoinPreview({ result, summary, onApprove }: {
  result: JoinResult;
  summary: JoinSummary;
  onApprove: (source: JoinSource, approved: boolean) => void;
}) {
  const { plan, action, totp } = result;
  const removing = action === "remove";
  const retained = new Map(result.retained.map(({ source, reasons }) => [source, reasons]));
  const untouchedPasskeys = new Set(result.passkeys.filter(key => key.action === "unchanged").map(key => key.source));
  const backedUp = new Set(result.totpBackups.filter(key => key.selected).map(key => key.source));

  const cards = summary.sources.map((card, index) => {
    const { name, outcome } = card;
    const source = plan.sources[index];
    const choice = (action === "archive" && result.archiveChoices.has(source)) ||
      (action !== "keep" && !!totp?.canArchiveOrRemove && totp.source === source);
    const approved = outcome !== "active";
    const reasons = choice ? [] : (retained.get(source) ?? []).filter(reason => {
      if (reason === passkeyWarning) return removing || untouchedPasskeys.has(source);
      if (reason === "Contains TOTP") return removing || !backedUp.has(source);
      return true;
    });
    let border = "border-input";
    if (reasons.length) border = "border-amber-600/60 dark:border-amber-300/60";
    else if (outcome === "removed") border = "border-destructive";

    return (
      <div key={source.entry.index} role="group" aria-label={name} data-node={`s${index % groupSize}`}
        className={`join-source space-y-1.5 rounded-xl border bg-card px-2 py-3 text-center text-xs ${border}`}>
        <bdi className="block text-[13px] font-semibold">{name}</bdi>
        {choice ? (
          <SourceChoice name={name} approved={approved} removing={removing}
            onChange={value => onApprove(source, value)} />
        ) : (
          <SourceStatus outcome={outcome} reasons={reasons} source={source} />
        )}
        <SourceNotes source={source} card={card} result={result} main={summary.main} choice={choice} />
        <Transfers card={card} />
      </div>
    );
  });

  return (
    <div role="region" aria-label="Join preview" className="-mx-4 divide-y border-y bg-background px-4 sm:-mx-6 sm:px-6">
      {Array.from({ length: Math.ceil(cards.length / groupSize) }, (_, group) => {
        const start = group * groupSize;
        const end = Math.min(start + groupSize, cards.length);
        const sources = summary.sources.slice(start, end);
        return (
          <div key={start} className="py-5">
            {cards.length > groupSize && (
              <p className="mb-3 text-xs font-medium text-muted-foreground">Logins {start + 1}–{end} of {cards.length}</p>
            )}
            <JoinMap start={start} main={plan.main} sources={sources} urlCount={summary.urlCount}>
              {cards.slice(start, end)}
            </JoinMap>
            <JoinFieldDetails sources={sources} />
          </div>
        );
      })}
    </div>
  );
}
