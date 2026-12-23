import {
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";

import {
  Download,
  LockKeyhole,
  AlertTriangle,
  CheckCircle2,
  Loader2,
} from "lucide-react";

import { useJsonImported } from "@/context/jsonImportedContext";
import { exportBitwarden, MIN_EXPORT_PASSWORD_LENGTH, MAX_PASSWORD_BYTES } from "@/lib/openInBitwarden";
import { importLimitWarnings } from "@/lib/vault/importLimits";

import { Button } from "@/components/ui/button";
import { StatisticCards } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
  DialogClose,
} from "@/components/ui/dialog";


export default function ExportVaultDialog() {
  const {
    originalVault,
    decryptedVault,
    changeCount,
    removedItemCount,
    markVaultExported,
    exportInProgress: busy,
    setExportInProgress,
  } = useJsonImported();

  const [open, setOpen] = useState(false);
  const limitWarnings = useMemo(
    () => open && decryptedVault ? importLimitWarnings(decryptedVault) : [],
    [open, decryptedVault]
  );

  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");

  const [error, setError] = useState("");

  const [exportedCount, setExportedCount] =
    useState<number | null>(null);

  const exporting = useRef(false);

  const passwordId = useId();
  const confirmationId = useId();

  const validPassword =
    Array.from(password).length >= MIN_EXPORT_PASSWORD_LENGTH &&
    password.trim().length > 0 &&
    new TextEncoder().encode(password).length <= MAX_PASSWORD_BYTES;

  const passwordsMatch =
    password === confirmation;

  const canExport =
    decryptedVault !== null &&
    validPassword &&
    passwordsMatch &&
    !busy &&
    exportedCount === null;

  // Clear credentials and export messages.
  function reset() {
    setPassword("");
    setConfirmation("");
    setError("");
    setExportedCount(null);
  }

  // Prevent closing the dialog while exporting.
  function changeDialogState(newState: boolean) {
    if (exporting.current) {
      return;
    }

    reset();
    setOpen(newState);
  }

  // Encrypt and save the current working vault.
  async function exportVault(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    const snapshot = decryptedVault;
    if (!canExport || !snapshot || !originalVault || exporting.current) {
      return;
    }

    exporting.current = true;
    setExportInProgress(true);
    setError("");
    setExportedCount(null);

    try {
      // The native command encrypts the vault and saves it via the system dialog.
      const operation = exportBitwarden(snapshot, password);
      setPassword("");
      setConfirmation("");

      if (await operation) {
        markVaultExported(originalVault, snapshot);
        setExportedCount(snapshot.items.length);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to export the vault.");
    } finally {
      exporting.current = false;
      setExportInProgress(false);
      setPassword("");
      setConfirmation("");
    }
  }

  const originalTotal =
    originalVault?.items.length ?? 0;

  const currentTotal =
    decryptedVault?.items.length ?? 0;
  const exportText = busy ? "Exporting encrypted JSON..." : "Export encrypted JSON";

  return (
    <Dialog
      open={open}
      onOpenChange={changeDialogState}
    >
      <DialogTrigger
        render={
          <Button
            size="sm"
            disabled={!decryptedVault}
          />
        }
      >
        <Download className="size-4" />

        Export vault
      </DialogTrigger>

      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle>
            Export Bitwarden vault
          </DialogTitle>

          <DialogDescription>
            Save the current working vault as a
            password-protected encrypted JSON file.
          </DialogDescription>
        </DialogHeader>

        {limitWarnings.length > 0 && (
          <div role="alert" className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            <p className="font-medium">This vault exceeds Bitwarden’s import limits.</p>
            <ul className="list-disc pl-5">
              {limitWarnings.map(warning => <li key={warning}>{warning}</li>)}
            </ul>
            <p>You can still save a complete encrypted backup. Bitwarden will reject it as a single import.</p>
          </div>
        )}

        {exportedCount !== null ? (
          <>
            {/* Successful export */}
            <div
              role="status"
              className="space-y-3 rounded-lg border border-green-500/30 bg-green-500/5 p-4"
            >
              <div className="flex items-center gap-2 text-green-600 dark:text-green-400">
                <CheckCircle2 className="size-5 shrink-0" />

                <p className="font-medium">
                  {limitWarnings.length ? "Encrypted backup saved" : "Vault exported successfully"}
                </p>
              </div>

              <p className="text-sm">
                {exportedCount} items were saved
                in the encrypted JSON file.
              </p>

              <p className="text-xs text-muted-foreground">
                Keep your export password in a safe
                place. It is required to decrypt or
                import this file.
              </p>
            </div>

            <p className="text-xs text-muted-foreground">
              Your original JSON and online Bitwarden
              vault remain unchanged. You can continue
              editing the working vault.
            </p>

            <DialogFooter>
              <DialogClose
                render={<Button />}
              >
                Done
              </DialogClose>
            </DialogFooter>
          </>
        ) : (
          <form
            className="space-y-4"
            onSubmit={exportVault}
          >
            {/* Export format */}
            <div className="flex items-start gap-3 rounded-lg border border-green-500/30 bg-green-500/5 p-3">
              <LockKeyhole className="mt-0.5 size-5 shrink-0 text-green-600 dark:text-green-400" />

              <div className="space-y-1">
                <p className="text-sm font-medium">
                  Password-protected encrypted JSON
                </p>

                <p className="text-xs text-muted-foreground">
                  Argon2id key derivation and
                  authenticated encryption using
                  Bitwarden's cryptographic library.
                </p>
              </div>
            </div>

            {/* Working vault summary */}
            <StatisticCards
              stats={[
                {
                  label: "Original items",
                  value: originalTotal,
                },
                {
                  label: "Exported items",
                  value: currentTotal,
                },
                {
                  label: "Removed items",
                  value: removedItemCount,
                },
              ]}
            />

            <p className="text-xs text-muted-foreground">
              Includes {changeCount} local{" "}
              {changeCount === 1
                ? "modification"
                : "modifications"}.
              All remaining items and folders will be
              included in the export.
            </p>

            {/* Export password */}
            <div className="space-y-2">
              <label
                htmlFor={passwordId}
                className="text-sm font-medium"
              >
                Export password
              </label>

              <Input
                id={passwordId}
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                disabled={busy}
                value={password}
                placeholder="Enter a strong password"
                aria-invalid={
                  password.length > 0 &&
                  !validPassword
                }
                onChange={(event) => {
                  setPassword(event.target.value);
                  setError("");
                }}
              />

              <p className="text-xs text-muted-foreground">
                Use a strong, unique password with at
                least {MIN_EXPORT_PASSWORD_LENGTH} characters and at most {MAX_PASSWORD_BYTES} UTF-8 bytes.
                It can differ from your original export
                password.
              </p>
            </div>

            {/* Password confirmation */}
            <div className="space-y-2">
              <label
                htmlFor={confirmationId}
                className="text-sm font-medium"
              >
                Confirm password
              </label>

              <Input
                id={confirmationId}
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                disabled={busy}
                value={confirmation}
                placeholder="Repeat the export password"
                aria-invalid={
                  confirmation.length > 0 &&
                  !passwordsMatch
                }
                onChange={(event) => {
                  setConfirmation(event.target.value);
                  setError("");
                }}
              />

              {confirmation.length > 0 && (
                <p
                  className={`text-xs ${
                    passwordsMatch
                      ? "text-green-600 dark:text-green-400"
                      : "text-destructive"
                  }`}
                >
                  {passwordsMatch
                    ? "Passwords match"
                    : "Passwords do not match"}
                </p>
              )}
            </div>

            {/* Bitwarden import warning */}
            <div className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />

              <div className="space-y-2">
                <p className="text-sm font-medium text-amber-600 dark:text-amber-400">
                  Important import information
                </p>

                <p className="text-xs">
                  Bitwarden imports create new entries
                  instead of updating existing ones.
                  Importing this file into a populated
                  vault may create duplicates.
                </p>

                <p className="text-xs">
                  Keep your original backup. Verify the
                  exported file before considering any
                  changes to your online vault.
                </p>
              </div>
            </div>

            {/* Export errors */}
            {error && (
              <div
                role="alert"
                className="rounded-md border border-destructive/30 p-3 text-sm text-destructive"
              >
                {error}
              </div>
            )}

            {/* Export progress */}
            {busy && (
              <div
                role="status"
                className="flex items-center gap-2 text-sm text-muted-foreground"
              >
                <Loader2 className="size-4 shrink-0 animate-spin" />

                {exportText}
              </div>
            )}

            <DialogFooter>
              <DialogClose
                render={
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                  />
                }
              >
                Cancel
              </DialogClose>

              <Button
                type="submit"
                disabled={!canExport}
              >
                {busy ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Download className="size-4" />
                )}

                {exportText}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
