import { useRef, useState, type ChangeEvent } from "react";
import { Button } from "@/components/ui/button";
import { useJsonImported } from "@/context/jsonImportedContext";
import {
  decryptBitwarden,
  isDecryptedVault,
  readEncryptedBitwardenExport,
} from "@/lib/openInBitwarden";
import { createDemoVault } from "@/lib/vault/demoVault";
import VaultPage from "@/pages/VaultPage";
import "./App.css";

function App() {
  const inputRef = useRef<HTMLInputElement>(null);

  // Access both encrypted and decrypted JSON from the same context.
  const {
    jsonImported,
    setJsonImported,
    decryptedVault,
    setDecryptedVault,
    isDemo,
  } = useJsonImported();

  const [password, setPassword] = useState("");
  const [decrypting, setDecrypting] = useState(false);
  const [importing, setImporting] = useState(false);
  const busy = importing || decrypting;

  const [currentPage, setCurrentPage] = useState<"home" | "vault">("home");

  function openFilePicker() {
    inputRef.current?.click();
  }

  function openVault() {
    setCurrentPage("vault");
  }

  function returnToHome() {
    setCurrentPage("home");
  }

  function openDemoVault() {
    setJsonImported(null);
    setPassword("");
    setDecryptedVault(createDemoVault(), true);
    openVault();
  }

  // Import the encrypted JSON and reset the previous vault.
  async function importJson(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];

    if (!file) {
      return;
    }

    setImporting(true);

    try {
      const json = await readEncryptedBitwardenExport(file);
      setJsonImported(json);
      setDecryptedVault(null);
      setPassword("");
    } catch (error) {
      alert(error instanceof Error ? error.message : "Unable to import JSON file");
    } finally {
      input.value = "";
      setImporting(false);
    }
  }

  // Decrypt the imported JSON using the Rust backend.
  async function decryptVault() {
    if (!jsonImported) {
      return;
    }

    setDecrypting(true);
    setDecryptedVault(null);

    try {
      const operation = decryptBitwarden(jsonImported, password);
      setPassword("");
      const result = await operation;

      if (!isDecryptedVault(result)) {
        throw new Error("Invalid vault structure");
      }

      // Store the complete decrypted JSON in context.
      setDecryptedVault(result);
      setJsonImported(null);
    } catch (error: unknown) {
      const message =
        error instanceof Error
          ? error.message
          : typeof error === "string"
            ? error
            : "Unknown error";

      alert(`Unable to decrypt the Bitwarden vault:\n${message}`);
    } finally {
      setPassword("");
      setDecrypting(false);
    }
  }

  // Display the vault after the user clicks View vault.
  if (currentPage === "vault" && decryptedVault !== null) {
    return <VaultPage goBack={returnToHome} />;
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-4">
      <img src="/vault-deduplicate.svg" alt="" width={112} height={112} />
      <h1 className="text-2xl font-bold">Vault Deduplicate</h1>

      <input
        ref={inputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={importJson}
      />

      <div className="flex flex-row gap-2">
        <Button
          onClick={openFilePicker}
          disabled={busy}
        >
          Import encrypted Bitwarden JSON
        </Button>

        <Button onClick={openDemoVault} disabled={busy}>
          Try app with dummy items
        </Button>
      </div>

      {jsonImported && decryptedVault === null && (
        <div className="flex flex-col gap-2">
          <label htmlFor="export-password">
            Enter your Bitwarden export password
          </label>

          <input
            id="export-password"
            type="password"
            className="rounded-md border px-3 py-2"
            placeholder="Password"
            value={password}
            disabled={busy}
            onChange={(event) => {
              setPassword(event.currentTarget.value);
            }}
          />

          <Button
            onClick={decryptVault}
            disabled={busy}
          >
            {decrypting ? "Decrypting..." : "Decrypt vault"}
          </Button>
        </div>
      )}

      {decryptedVault !== null && (
        <div className="flex flex-col items-center gap-2">
          <p className="text-green-600">
            {isDemo ? "Demo vault loaded" : "Vault successfully decrypted"}
          </p>

          <Button onClick={openVault} disabled={importing}>
            View vault
          </Button>
        </div>
      )}
    </main>
  );
}

export default App;
