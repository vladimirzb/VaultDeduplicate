import { useId } from "react";
import { Info, TriangleAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { extraFieldsWarning, type JoinSource } from "@/lib/vault/joinDuplicates";

function ExtraFieldsInfo({ source }: { source: JoinSource }) {
  const description = useId();
  return (
    <Tooltip>
      <TooltipTrigger delay={150} closeOnClick={false}
        render={<Button type="button" variant="ghost" size="icon-xs" />}
        aria-label={`Which fields won’t transfer from ${source.entry.displayName}?`}
        aria-describedby={description}
        className="-my-0.5 rounded-full align-middle hover:bg-amber-500/15 hover:text-inherit motion-safe:hover:scale-110 motion-reduce:transition-none">
        <Info aria-hidden="true" className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent id={description} role="tooltip" align="start"
        className="block space-y-1.5 p-3 [overflow-wrap:anywhere] motion-reduce:animate-none!">
        <p className="font-semibold">This login stays to prevent data loss.</p>
        {source.unmergedFields.map(({ path, missing }) => (
          <div key={path}>
            <code className="block">{path}</code>
            {missing ? "Missing from the kept login" : "Different value on the kept login"}
          </div>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}

export default function Warnings({ reasons, source, inline }: { reasons: string[]; source?: JoinSource; inline?: boolean }) {
  if (!reasons.length) return null;
  const text = reasons.map((reason, index) => (
    <span key={reason}>
      {index > 0 && " · "}{reason}
      {source && reason === extraFieldsWarning && <ExtraFieldsInfo source={source} />}
    </span>
  ));
  if (inline) return text;
  return (
    <Alert role="note" className="border-0 bg-transparent p-0 text-amber-800 dark:text-amber-300">
      <TriangleAlert className="size-3.5" />
      <AlertDescription className="text-xs leading-5 text-inherit">{text}</AlertDescription>
    </Alert>
  );
}
