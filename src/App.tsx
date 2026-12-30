import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, FileLock2, FolderOpen, Loader2, LockKeyhole, X } from "lucide-react";
import { useReveal } from "@/components/shared/useReveal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useJsonImported } from "@/context/jsonImportedContext";
import {
  DEMO_PASSWORD, decryptBitwarden, isDecryptedVault, readEncryptedBitwardenExport, type BitwardenVault,
} from "@/lib/openInBitwarden";
import demoJson from "@/lib/vault/demo.json?raw";
import passkeyDemoJson from "@/lib/vault/demo-passkeys.json?raw";
import edgeDemoJson from "@/lib/vault/demo-edge-cases.json?raw";
import "./App.css";

const VaultPage = lazy(() => import("@/pages/VaultPage"));
const demos = [
  { name: "demo.json", title: "Everyday duplicates", data: demoJson },
  { name: "demo-passkeys.json", title: "Multiple passkeys", data: passkeyDemoJson },
  { name: "demo-edge-cases.json", title: "Edge cases · 120 items", data: edgeDemoJson },
];

function ImportHeading({ file }: { file: { isDemo: boolean } | null }) {
  let title = "Open a Bitwarden vault";
  let instructions = "Find duplicate logins and merge them into a new encrypted copy.";
  if (file?.isDemo) {
    title = "Unlock the demo vault";
    instructions = "Choose a sample vault. The demo password is already filled in.";
  } else if (file) {
    title = "Unlock your export";
    instructions = "Use the password you chose when exporting this file.";
  }

  return (
    <>
      <h1 className="text-[1.75rem] font-semibold tracking-tight">{title}</h1>
      <p className="mt-1.5 mb-6 text-sm leading-relaxed text-muted-foreground">{instructions}</p>
    </>
  );
}

function ImportVault() {
  const { setDecryptedVault } = useJsonImported();
  const fileInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const unlockButton = useRef<HTMLButtonElement>(null);
  const [file, setFile] = useState<{ name: string; vault: BitwardenVault; isDemo: boolean } | null>(null);
  const [password, setPassword] = useState("");
  const reveal = useReveal();
  const visible = reveal.visible.has("password");
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Restore focus when the file picker disappears, unless the user moved elsewhere.
  const isDemo = file?.isDemo;
  useEffect(() => {
    if (isDemo === undefined || document.activeElement !== document.body) return;
    const target = isDemo ? unlockButton : passwordInput;
    target.current?.focus();
  }, [isDemo]);

  async function selectFile(input: File | undefined, isDemo = false) {
    if (busy || !input) return;
    setBusy(true);
    setError("");
    try {
      const vault = await readEncryptedBitwardenExport(input);
      setFile({ name: input.name, vault, isDemo });
      setPassword(isDemo ? DEMO_PASSWORD : "");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to read the file.");
    } finally {
      setBusy(false);
    }
  }

  function clearFile() {
    setFile(null);
    setPassword("");
    reveal.hide();
    setError("");
  }

  function selectDemo(demo: typeof demos[number]) {
    reveal.hide();
    void selectFile(new File([demo.data], demo.name), true);
  }

  async function unlock(event: FormEvent) {
    event.preventDefault();
    if (!file || !password || busy) return;
    setError("");
    setBusy(true);
    reveal.hide();
    setPassword("");
    try {
      const result = await decryptBitwarden(file.vault, password);
      if (!isDecryptedVault(result)) throw new Error("Invalid vault structure.");
      setDecryptedVault(result, file.isDemo);
    } catch (error) {
      if (file.isDemo) setPassword(DEMO_PASSWORD);
      setError(error instanceof Error ? error.message : "Unable to unlock this file.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex flex-1 items-center justify-center px-6 py-10">
      <section className="w-full max-w-md">
        <ImportHeading file={file} />

        {file ? (
          <form onSubmit={event => void unlock(event)} className="space-y-5">
            <div className="flex items-center gap-3 rounded-xl border bg-card p-3">
              {file.isDemo ? (
                <RadioGroup aria-label="Demo vault" value={file.name} disabled={busy}
                  className="gap-2"
                  onValueChange={name => {
                    const demo = demos.find(item => item.name === name);
                    if (demo) selectDemo(demo);
                  }}>
                  {demos.map(demo => (
                    <Label key={demo.name} className="cursor-pointer py-1">
                      <RadioGroupItem value={demo.name} /> {demo.title}
                    </Label>
                  ))}
                </RadioGroup>
              ) : <>
                <FileLock2 className="size-5 shrink-0 text-primary" />
                <bdi className="flex-1 truncate text-sm font-medium">{file.name}</bdi>
              </>}
              <Button type="button" variant="ghost" size="icon-sm" disabled={busy} onClick={clearFile}
                aria-label="Choose another file"><X /></Button>
            </div>
            <div>
              <label className="mb-2 block text-sm font-medium" htmlFor="export-password">Export password</label>
              <div className="relative">
                <Input ref={passwordInput} id="export-password" type={visible ? "text" : "password"}
                  autoComplete="off" spellCheck={false} className="h-10 bg-card pr-10"
                  value={password} disabled={busy} onChange={(event) => setPassword(event.target.value)} />
                <Button type="button" variant="ghost" size="icon-sm" className="absolute top-1.5 right-1.5"
                  aria-label={visible ? "Hide password" : "Show password"} onClick={() => reveal.toggle("password")}>
                  {visible ? <EyeOff /> : <Eye />}
                </Button>
              </div>
            </div>
            <Button ref={unlockButton} className="h-10 w-full" type="submit" disabled={busy || !password}>
              {busy ? <><Loader2 className="animate-spin" /> Unlocking…</> : <>Unlock vault <ArrowRight /></>}
            </Button>
          </form>
        ) : (
          <>
            <input type="file" accept=".json,application/json" className="hidden" ref={fileInput}
              onChange={(event) => {
                void selectFile(event.target.files?.[0]);
                event.target.value = "";
              }} />
            <div className="drop-zone" data-dragging={dragging}
              onDragOver={event => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                void selectFile(event.dataTransfer.files[0]);
              }}>
              <FileLock2 className="mb-4 size-9 text-primary" strokeWidth={1.5} />
              <p className="font-medium">Drop your encrypted JSON here</p>
              <p className="mt-1 mb-5 text-sm text-muted-foreground">Password-protected export</p>
              <Button size="lg" className="px-5" disabled={busy} onClick={() => fileInput.current?.click()}>
                <FolderOpen /> {busy ? "Reading…" : "Choose file"}
              </Button>
            </div>
          </>
        )}
        {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
        <p className="mt-5 flex items-center gap-2 text-[13px] text-muted-foreground">
          <LockKeyhole className="size-3.5 shrink-0" /> Your vault is processed on this device.
        </p>
        {!file && (
          <div className="mt-6 flex items-center justify-between gap-2 border-t pt-4 text-sm text-muted-foreground">
            <span>Just exploring?</span>
            <Button variant="link" className="px-0" disabled={busy}
              onClick={() => selectDemo(demos[0])}>Try the demo vault <ArrowRight /></Button>
          </div>
        )}
      </section>
    </main>
  );
}

export default function App() {
  const { decryptedVault, setDecryptedVault } = useJsonImported();
  if (!decryptedVault) return <ImportVault />;
  return (
    <Suspense fallback={<p role="status" className="m-auto">Opening vault…</p>}>
      <VaultPage goBack={() => setDecryptedVault(null)} />
    </Suspense>
  );
}
