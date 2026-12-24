import { Clock3, ExternalLink, List, ShieldCheck } from "lucide-react";
import { useJsonImported } from "@/context/jsonImportedContext";
import { openInBitwarden, type VaultItem } from "@/lib/openInBitwarden";
import type { DuplicateEntry } from "@/lib/vault/findDuplicates";
import { Button } from "@/components/ui/button";

export function OpenInBitwardenButton({ itemId }: { itemId: string | null | undefined }) {
  const { canOpenItem } = useJsonImported();
  if (!canOpenItem(itemId)) return null;

  return (
    <Button variant="ghost" size="sm" className="text-primary" onClick={() => openInBitwarden(itemId)}>
      Open in Bitwarden <ExternalLink aria-hidden="true" />
    </Button>
  );
}

export function CustomFieldCount({ item }: { item: VaultItem }) {
  const count = item.fields?.length;
  if (!count) return null;
  return (
    <span className="inline-flex items-center gap-1 align-middle text-xs font-medium text-amber-800 dark:text-amber-300">
      <List aria-hidden="true" className="size-3.5" />
      {count} custom {count === 1 ? "field" : "fields"}
    </span>
  );
}

export function LoginIndicators({ entry, latest, showTotp = true, showPasskey = true }: {
  entry: DuplicateEntry; latest: boolean; showTotp?: boolean; showPasskey?: boolean;
}) {
  const totp = entry.totpStatus === "invalid" ? "Invalid TOTP" : showTotp && entry.totpStatus === "configured" && "TOTP";
  const passkeys = entry.item.login?.fido2Credentials?.length ?? 0;
  const passkey = showPasskey && entry.hasPasskey && (passkeys > 1 ? `${passkeys} passkeys` : "Passkey");
  if (!latest && !totp && !passkey && !entry.item.fields?.length) return null;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium">
      {latest && (
        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
          <Clock3 className="size-3.5" /> Latest
        </span>
      )}
      {(totp || passkey) && (
        <span className="inline-flex items-center gap-1 text-amber-800 dark:text-amber-300">
          <ShieldCheck className="size-3.5" />
          {[totp, passkey].filter(Boolean).join(" · ")}
        </span>
      )}
      <CustomFieldCount item={entry.item} />
    </span>
  );
}
