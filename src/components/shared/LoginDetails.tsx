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
    <Button variant="ghost" size="sm" className="text-primary" onClick={() => void openInBitwarden(itemId)}>
      Open in Bitwarden <ExternalLink aria-hidden="true" />
    </Button>
  );
}

function credentialLabels(item: VaultItem, showTotp = true, showPasskey = true) {
  const status = getTotpStatus(item.login?.totp);
  let totp;
  if (status === "invalid") totp = "Invalid TOTP";
  else if (showTotp && status === "configured") totp = "TOTP";

  const passkeyCount = item.login?.fido2Credentials?.length ?? 0;
  let passkey;
  if (showPasskey && passkeyCount > 0) {
    passkey = passkeyCount === 1 ? "Passkey" : `${passkeyCount} passkeys`;
  }
  return { totp, passkey };
}

export function LoginIndicators({ item, latest, showTotp, showPasskey }: {
  item: VaultItem;
  latest?: boolean;
  showTotp?: boolean;
  showPasskey?: boolean;
}) {
  const { totp, passkey } = credentialLabels(item, showTotp, showPasskey);
  const fields = item.fields?.length ?? 0;
  const hasKeys = totp || passkey;
  if (!latest && !hasKeys && !fields) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 align-middle text-xs font-medium text-amber-800 dark:text-amber-300">
      {latest && (
        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
          <Clock3 aria-hidden="true" className="size-3.5" /> Latest
        </span>
      )}
      {hasKeys && (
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
