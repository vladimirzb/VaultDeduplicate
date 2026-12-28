import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import type { JoinSummary } from "@/lib/vault/joinSummary";

export default function JoinFieldDetails({ sources, applied = false }: { sources: JoinSummary["sources"]; applied?: boolean }) {
  if (!sources.some(source => source.fieldActions)) return null;
  const labels = {
    new: applied ? "Copied" : "Will copy",
    rename: applied ? "Copied with numbered name" : "Will copy with numbered name",
    matches: "Already on kept login", skipped: "Skipped", shared: "Shared", unavailable: "Blocked",
  };
  return (
    <Accordion className="mt-2">
      <AccordionItem>
        <AccordionTrigger className="items-center text-xs text-muted-foreground">
          Custom field details
        </AccordionTrigger>
        <AccordionContent className="space-y-2 text-xs">
          {sources.map(({ name, fieldActions }, index) => fieldActions && (
            <div key={index} className="space-y-1">
              <bdi className="font-semibold">{name}</bdi>
              {fieldActions.map((action, i) => (
                <p key={i} className={action === "skipped" || action === "unavailable" ? "text-amber-800 dark:text-amber-300" : undefined}>
                  Field {i + 1} · {labels[action]}
                </p>
              ))}
            </div>
          ))}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
