import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { useReveal } from "./useReveal";
import type { CellValue } from "@/lib/vault/compareLogins";

export function RevealButton({ id, description, reveal }: {
  id: string;
  description: string;
  reveal: ReturnType<typeof useReveal>;
}) {
  const visible = reveal.visible.has(id);
  return (
    <Tooltip>
      {/* The default press movement would trigger a scrollbar in short cells. */}
      <TooltipTrigger
        render={<Button type="button" size="icon-sm" variant={visible ? "secondary" : "ghost"}
          className={visible ? undefined : "text-muted-foreground"} />}
        className="translate-none! focus-visible:ring-0 focus-visible:inset-ring-2 focus-visible:inset-ring-ring"
        aria-label={`${visible ? "Hide" : "Reveal"} ${description}`}
        onClick={() => reveal.toggle(id)}
      >
        {visible ? <EyeOff /> : <Eye />}
      </TooltipTrigger>
      <TooltipContent>{visible ? "Hide value" : "Reveal value"}</TooltipContent>
    </Tooltip>
  );
}

export default function FieldValues({ values, name, login, reveal, entryNumber, checkboxId }: {
  values: CellValue[];
  name: string;
  login: string;
  reveal: ReturnType<typeof useReveal>;
  entryNumber?: number;
  checkboxId?: string;
}) {
  return values.map(({ label, detail, id }, i) => {
    if (!id) {
      const protectedField = label !== "—" && ["TOTP", "Passkeys", "Custom fields", "Additional data"].includes(name);
      return <div key={i} className={protectedField ? "text-amber-800 dark:text-amber-300" : undefined}>{label}</div>;
    }
    const visible = reveal.visible.has(id);
    let displayValue = label;
    if (visible) {
      displayValue = typeof detail === "string" ? detail : JSON.stringify(detail, null, 2);
    }

    const keepLabelOnOneLine = name === "Custom fields" && !visible;
    const number = entryNumber ?? (values.length > 1 ? i + 1 : undefined);
    const description = `${name.toLowerCase()} for ${login}${number ? `, entry ${number}` : ""}`;
    return (
      <div className="flex min-w-0 items-start gap-1" key={id}>
        {checkboxId && !visible ? (
          <Label htmlFor={checkboxId} className="block min-w-0 cursor-pointer py-1 text-[length:inherit] leading-5 font-normal">
            {label}
          </Label>
        ) : (
          <span className={keepLabelOnOneLine ? "whitespace-nowrap py-1" : "min-w-0 whitespace-pre-wrap py-1"}>
            {displayValue}
          </span>
        )}
        <RevealButton id={id} description={description} reveal={reveal} />
      </div>
    );
  });
}
