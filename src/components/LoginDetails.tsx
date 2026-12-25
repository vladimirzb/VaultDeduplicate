import { Clock3, ExternalLink, KeyRound, List, ShieldCheck } from "lucide-react";
import { useJsonImported } from "@/context/jsonImportedContext";
import { openInBitwarden, type VaultItem } from "@/lib/openInBitwarden";
import { getTotpStatus } from "@/lib/vault/findDuplicates";
import { Button } from "@/components/ui/button";

export const LoginIcons = { totp: ShieldCheck, passkey: KeyRound, fields: List };

export function OpenInBitwardenButton({ itemId }: { itemId: string | null | undefined }) {
  const { canOpenItem } = useJsonImported();
  if (!canOpenItem(itemId)) return null;

  return (
    <Button variant="ghost" size="sm" className="text-primary" onClick={() => openInBitwarden(itemId)}>
      Open in Bitwarden <ExternalLink aria-hidden="true" />
    </Button>
  );
}

export function LoginIndicators({ item, latest = false, showTotp = true, showPasskey = true }: {
  item: VaultItem; latest?: boolean; showTotp?: boolean; showPasskey?: boolean;
}) {
  const status = getTotpStatus(item.login?.totp);
  const totp = status === "invalid" ? "Invalid TOTP" : showTotp && status === "configured" && "TOTP";
  const passkeys = item.login?.fido2Credentials?.length ?? 0;
  const passkey = showPasskey && passkeys > 0 && (passkeys > 1 ? `${passkeys} passkeys` : "Passkey");
  const fields = item.fields?.length ?? 0;
  if (!latest && !totp && !passkey && !fields) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 align-middle text-xs font-medium text-amber-800 dark:text-amber-300">
      {latest && (
        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
          <Clock3 aria-hidden="true" className="size-3.5" /> Latest
        </span>
      )}
      {(totp || passkey) && (
        <span className="inline-flex items-center gap-1">
          {totp && <><LoginIcons.totp aria-hidden="true" className="size-3.5" />{totp}</>}
          {totp && passkey && " · "}
          {passkey && <><LoginIcons.passkey aria-hidden="true" className="size-3.5" />{passkey}</>}
        </span>
      )}
      {fields > 0 && (
        <span className="inline-flex items-center gap-1">
          <LoginIcons.fields aria-hidden="true" className="size-3.5" />
          {fields} custom {fields === 1 ? "field" : "fields"}
        </span>
      )}
    </span>
  );
}
