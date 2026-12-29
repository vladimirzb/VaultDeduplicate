import { useState } from "react";
import { ChevronRight, FileInput } from "lucide-react";
import JoinDiagram from "@/components/join/diagram/JoinDiagram";
import { Button } from "@/components/ui/button";
import { useJsonImported } from "@/context/jsonImportedContext";

export default function ProgressPage() {
  const { history, originalCounts, currentCounts } = useJsonImported();
  const [selection, setSelection] = useState(history.length - 1);
  // Undo can remove the selected join while this page is open.
  const index = Math.min(selection, history.length - 1);
  if (!history.length) {
    return (
      <section className="space-y-1 rounded-xl border bg-card p-8 text-center text-sm" role="status">
        <h2 className="font-semibold">No joins yet</h2>
        <p className="text-muted-foreground">Joins you apply during this session will appear here.</p>
      </section>
    );
  }

  const { join } = history[index];
  const active = join.sources.length - join.archived - join.removed;
  const outcomes = [
    join.urlCount && `${join.urlCount} URL${join.urlCount === 1 ? "" : "s"} added`,
    join.archived && `${join.archived} archived`,
    join.removed && `${join.removed} removed from export`,
    active && `${active} remained active`,
  ].filter(Boolean).join(" · ");

  return (
    <div className="grid items-start gap-4 text-sm [overflow-wrap:anywhere] lg:grid-cols-[minmax(14rem,25%)_minmax(0,1fr)]">
      <section className="min-w-0 rounded-xl border bg-card">
        <h2 className="border-b px-4 py-3 font-semibold">This session</h2>
        <div className="grid max-h-56 gap-1 overflow-y-auto p-2 lg:max-h-[60vh]">
          {history.slice().reverse().map(({ join, activeBefore }, position) => {
            const i = history.length - 1 - position;
            const activeAfter = history[i + 1]?.activeBefore ?? currentCounts.active;
            return (
              <Button key={i} variant="ghost" aria-pressed={i === index} onClick={() => setSelection(i)}
                className="h-auto min-w-0 justify-start gap-3 py-3 text-left whitespace-normal aria-pressed:border-primary/50 aria-pressed:bg-secondary aria-pressed:text-primary">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-current/40 text-xs">
                  <span className="sr-only">Join </span>{i + 1}
                </span>
                <span className="min-w-0 space-y-1">
                  <bdi className="block">{join.main}</bdi>
                  <span className="block text-xs font-normal text-muted-foreground tabular-nums">
                    {activeBefore} → {activeAfter} active
                  </span>
                </span>
                {i === index && <ChevronRight className="ml-auto" aria-hidden="true" />}
              </Button>
            );
          })}
          <div className="flex items-center gap-3 px-3 py-2 text-muted-foreground">
            <FileInput className="mx-1.5 size-4" aria-hidden="true" />
            <div>Imported vault<p className="mt-1 text-xs">{originalCounts.active} active</p></div>
          </div>
        </div>
      </section>

      <section className="min-w-0 rounded-xl border bg-card">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3" aria-live="polite">
          <h2 className="font-semibold">Join {index + 1} · <bdi>{join.main}</bdi></h2>
          <p className="text-xs text-muted-foreground">{outcomes}</p>
        </header>
        <div className="p-1.5 md:p-3">
          <JoinDiagram key={index} join={join} />
        </div>
      </section>
    </div>
  );
}
