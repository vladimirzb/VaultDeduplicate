import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { LoginIcons } from "@/components/shared/LoginDetails";
import JoinFieldDetails from "./JoinFieldDetails";
import { Button } from "@/components/ui/button";
import type { JoinSummary } from "@/lib/vault/joinSummary";

export default function JoinDiagram({ join }: { join: JoinSummary }) {
  const host = useRef<HTMLDivElement>(null);
  const totp = useRef<SVGSVGElement>(null);
  const passkey = useRef<SVGSVGElement>(null);
  const fields = useRef<SVGSVGElement>(null);
  const [start, setStart] = useState(0);
  const size = 4;
  const total = join.sources.length;
  const sources = useMemo(() => join.sources.slice(start, start + size), [join, start]);
  useLayoutEffect(() => {
    const element = host.current!;
    let cancelled = false;
    element.textContent = "Drawing join diagram…";
    import("./renderJoinDiagram").then(({ renderJoinDiagram }) => {
      if (cancelled) return;
      renderJoinDiagram(element, join.main, sources, {
        totp: totp.current!, passkey: passkey.current!, fields: fields.current!,
      });
    }).catch(() => {
      if (cancelled) return;
      element.textContent = sources.map(({ name, outcome, transfers, reused = [] }) =>
        `${name} · ${outcome} · ${[...transfers.map(t => t.label), ...reused].join(", ") || "Nothing copied"}`).join("\n");
    });
    return () => { cancelled = true; };
  }, [join.main, sources]);

  return (
    <>
      <div hidden>
        <LoginIcons.totp ref={totp} size={14} aria-hidden="true" />
        <LoginIcons.passkey ref={passkey} size={14} aria-hidden="true" />
        <LoginIcons.fields ref={fields} size={14} aria-hidden="true" />
      </div>
      <div role="region" aria-label="Applied join" tabIndex={0}
        className="join-diagram [overflow-wrap:anywhere]">
        <div ref={host} className="whitespace-pre-line" />
        {sources.map(({ name, skipped }, index) => skipped && (
          <p key={index} className="mt-2 text-xs text-amber-800 dark:text-amber-300">
            <bdi className="font-semibold">{name}</bdi> · {Object.values(skipped).join(" · ")}
          </p>
        ))}
        <JoinFieldDetails key={start} sources={sources} applied />
        {sources.map(({ name, removal }, index) => removal && (removal.omitted.length > 0 || removal.matched.length > 0) && (
          <div key={index} className="mt-2 flex flex-wrap gap-x-3 text-xs leading-5">
            <bdi className="font-semibold">{name}</bdi>
            {removal.omitted.length > 0 && (
              <span className="text-destructive">Excluded with login · {removal.omitted.join(", ")}</span>
            )}
            {removal.matched.length > 0 && (
              <span className="text-muted-foreground">Already on kept login · {removal.matched.join(", ")}</span>
            )}
          </div>
        ))}
      </div>
      {total > size && (
        <div className="mt-2 flex items-center justify-center gap-3 text-xs">
          <Button variant="outline" size="sm" disabled={!start} onClick={() => setStart(start - size)}>Previous</Button>
          <span aria-live="polite">Logins {start + 1}–{Math.min(start + size, total)} of {total}</span>
          <Button variant="outline" size="sm" disabled={start + size >= total} onClick={() => setStart(start + size)}>Next</Button>
        </div>
      )}
    </>
  );
}
