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
import { exportBitwarden, missingExportFields, MIN_EXPORT_PASSWORD_LENGTH, MAX_PASSWORD_BYTES } from "@/lib/openInBitwarden";
import { importLimitWarnings } from "@/lib/vault/importLimits";

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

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

function isValidExportPassword(password: string) {
  return Array.from(password).length >= MIN_EXPORT_PASSWORD_LENGTH &&
    password.trim().length > 0 &&
    new TextEncoder().encode(password).length <= MAX_PASSWORD_BYTES;
}

function ExportHeader({ complete }: { complete: boolean }) {
  const { currentCounts, removedItemCount, decryptedVault } = useJsonImported();
  const defaults = decryptedVault && Object.entries(missingExportFields(decryptedVault))
    .map(([name, value]) => `"${name}": ${JSON.stringify(value)}`).join(" and ");
  return (
    <DialogHeader className="-mx-4 gap-0 border-b">
      <DialogTitle className="px-5 pb-4 pr-12 text-lg font-semibold">Export encrypted vault</DialogTitle>
      {!complete && (
        <DialogDescription className="border-t px-5 py-4 text-xs">
          <span className="mb-1 block text-sm font-semibold text-foreground">
            {currentCounts.total} {currentCounts.total === 1 ? "item" : "items"}
            {currentCounts.archived > 0 && `, including ${currentCounts.archived} archived ${currentCounts.archived === 1 ? "item" : "items"}`}
            {" · "}<span className={removedItemCount ? "text-destructive" : undefined}>{removedItemCount} removed</span>
          </span>
          All folders included. Your original file stays unchanged.
          {defaults && (
            <span className="mt-1 block">
              The export adds <code>{defaults}</code> to the vault JSON before encrypting it.
            </span>
          )}
        </DialogDescription>
      )}
    </DialogHeader>
  );
}

function PasswordConfirmation({ value, matches, busy, onChange }: {
  value: string; matches: boolean; busy: boolean; onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Confirm password</Label>

      <Input
        id={id}
        type="password"
        autoComplete="new-password"
        spellCheck={false}
        disabled={busy}
        value={value}
        aria-describedby={value ? `${id}-status` : undefined}
        aria-invalid={
          value.length > 0 &&
          !matches
        }
        onChange={event => onChange(event.target.value)}
      />

      {value.length > 0 && (
        <p
          id={`${id}-status`}
          role="status"
          className={`text-xs ${
            matches
              ? "text-green-700 dark:text-green-400"
              : "text-destructive"
          }`}
        >
          {matches
            ? "Passwords match"
            : "Passwords do not match"}
        </p>
      )}
    </div>
  );
}

export default function ExportVaultDialog() {
  const {
    originalVault,
    decryptedVault,
    currentCounts,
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

  const [exportedCount, setExportedCount] = useState<number | null>(null);

  const exporting = useRef(false);

  const passwordId = useId();

  const validPassword = isValidExportPassword(password);
  const passwordsMatch = password === confirmation;
  const exportComplete = exportedCount !== null;

  const canExport =
    decryptedVault !== null &&
    validPassword &&
    passwordsMatch &&
    !busy &&
    !exportComplete;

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
    reset();

    try {
      // The native command encrypts the vault and saves it via the system dialog.
      if (await exportBitwarden(snapshot, password)) {
        markVaultExported(originalVault, snapshot);
        setExportedCount(snapshot.items.length);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to export the vault.");
    } finally {
      exporting.current = false;
      setExportInProgress(false);
    }
  }

  const exportText = busy ? "Exporting encrypted JSON..." : "Export encrypted JSON";


  return (
    <Dialog
      open={open}
      onOpenChange={changeDialogState}
    >
      <DialogTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            disabled={!decryptedVault}
          />
        }
      >
        <Download className="size-4" />

        Export vault
      </DialogTrigger>

      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        showCloseButton={!busy}
      >
        <ExportHeader complete={exportComplete} />

        {limitWarnings.length > 0 && (
          <div role="alert" className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            <p className="font-medium">This vault exceeds Bitwarden’s import limits.</p>
            <ul className="list-disc pl-5">
              {limitWarnings.map(warning => <li key={warning}>{warning}</li>)}
            </ul>
            <p>You can still save a complete encrypted backup. Bitwarden will reject it as a single import.</p>
          </div>
        )}

        {exportComplete ? (
          <>
            {/* Successful export */}
            <div
              role="status"
              className="space-y-3 rounded-lg border border-green-500/30 bg-green-500/5 p-4"
            >
              <div className="flex items-center gap-2 text-green-700 dark:text-green-400">
                <CheckCircle2 className="size-5 shrink-0" />

                <p className="font-medium">
                  {limitWarnings.length ? "Encrypted backup saved" : "Vault exported successfully"}
                </p>
              </div>

              <p className="text-sm">
                {exportedCount} {exportedCount === 1 ? "item was" : "items were"} saved in the encrypted JSON file.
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
            <div className="space-y-2">
              <Label htmlFor={passwordId}>Export password</Label>

              <Input
                id={passwordId}
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                disabled={busy}
                value={password}
                aria-describedby={`${passwordId}-help`}
                aria-invalid={
                  password.length > 0 &&
                  !validPassword
                }
                onChange={(event) => {
                  setPassword(event.target.value);
                  setError("");
                }}
              />

              <p id={`${passwordId}-help`} className="text-xs text-muted-foreground">
                Use a strong, unique password of at least {MIN_EXPORT_PASSWORD_LENGTH} characters and up to {MAX_PASSWORD_BYTES.toLocaleString("en-US")} UTF-8 bytes.
              </p>
            </div>

            <PasswordConfirmation value={confirmation} matches={passwordsMatch} busy={busy}
              onChange={value => {
                setConfirmation(value);
                setError("");
              }} />

            <Accordion>
              <AccordionItem value="encryption">
                <AccordionTrigger type="button" className="flex-none items-center gap-2 py-1 text-xs text-muted-foreground">
                  <LockKeyhole className="size-4" /> Encryption details
                </AccordionTrigger>
                <AccordionContent className="pt-1 pb-0 text-xs leading-5 text-muted-foreground">
                  Bitwarden’s library protects this JSON with Argon2id key derivation and authenticated encryption.
                  Your password can differ from the original export password.
                </AccordionContent>
              </AccordionItem>
            </Accordion>

            <Alert role="note" className="gap-y-1 border-0 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-300">
              <AlertTriangle />
              <AlertTitle>Importing can create duplicates</AlertTitle>
              <AlertDescription className="space-y-1 text-xs leading-5 text-inherit">
                <div>
                  Bitwarden imports add new entries.
                  {currentCounts.archived > 0 && " Importing won’t archive existing logins. Bitwarden Archive requires a paid plan."}
                </div>
                <div>Keep your original backup and verify the new file before editing your online vault.</div>
              </AlertDescription>
            </Alert>

            {/* Export errors */}
            {error && (
              <div
                role="alert"
                className="rounded-md border border-destructive/30 p-3 text-sm text-destructive"
              >
                {error}
              </div>
            )}

            <span role="status" className="sr-only">{busy && exportText}</span>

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
