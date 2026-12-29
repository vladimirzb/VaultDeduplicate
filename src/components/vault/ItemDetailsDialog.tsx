import { useMemo, useRef } from "react";
import { Braces } from "lucide-react";
import FieldValues from "@/components/shared/FieldValues";
import { LoginIndicators, OpenInBitwardenButton } from "@/components/shared/LoginDetails";
import RevealAllButton from "@/components/shared/RevealAllButton";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useReveal } from "@/components/shared/useReveal";
import { parseItemDate, type VaultItem } from "@/lib/openInBitwarden";
import { itemDetails } from "@/lib/vault/itemDetails";
import { formatItemDate } from "@/lib/vault/joinDuplicates";

export default function ItemDetailsDialog({ item, name, type, onClose }: {
  item: VaultItem; name: string; type: string; onClose: () => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const reveal = useReveal();
  const showJson = reveal.visible.has("item-json");
  const rows = useMemo(() => itemDetails(item), [item]);
  const ids = rows.flatMap(row => row.values.flatMap(value => value.id ? [value.id] : []));

  let details;
  if (showJson) {
    details = (
      <pre role="region" aria-label="Item JSON" tabIndex={0}
        className="overflow-auto px-5 py-4 text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">
        {JSON.stringify(item, null, 2)}
      </pre>
    );
  } else if (rows.length) {
    details = (
      <dl className="divide-y overflow-y-auto px-5 py-1">
        {rows.map(row => (
          <div key={row.name} className="grid gap-x-4 py-2 sm:grid-cols-[8rem_1fr]">
            <dt className="py-1 text-muted-foreground">{row.name}</dt>
            <dd className="min-w-0 self-center wrap-anywhere [&>div]:justify-between">
              <FieldValues values={row.values} name={row.name} login={name} reveal={reveal} />
            </dd>
          </div>
        ))}
      </dl>
    );
  } else {
    details = <p className="px-5 py-4 text-muted-foreground">No additional details.</p>;
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent initialFocus={title} className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 p-0 sm:max-w-lg">
        <DialogHeader className="gap-1 border-b py-4 pr-12 pl-5">
          <DialogTitle ref={title} tabIndex={-1} className="max-h-[20dvh] overflow-auto leading-snug wrap-anywhere outline-none">
            {name}
          </DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span>
              {type}
              {item.deletedDate ? " · In trash" : item.archivedDate && (
                <> · Archived <time dateTime={item.archivedDate}>{formatItemDate(parseItemDate(item.archivedDate))}</time></>
              )}
            </span>
            <LoginIndicators item={item} />
          </DialogDescription>
        </DialogHeader>
        {details}
        <DialogFooter className="m-0 flex-row flex-wrap items-center px-5 py-3 sm:justify-start">
          {!showJson && <RevealAllButton reveal={reveal} ids={ids} />}
          <Button variant="outline" size="sm" onClick={showJson ? reveal.hide : () => reveal.showAll(["item-json"])}>
            <Braces aria-hidden="true" /> {showJson ? "Hide JSON" : "Reveal JSON"}
          </Button>
          <OpenInBitwardenButton itemId={item.id} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
