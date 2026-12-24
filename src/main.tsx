import React, { useEffect, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import { Minus, Plus } from "lucide-react";
import { version } from "../package-lock.json";
import App from "./App";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { JsonImportedProvider, useJsonImported } from "@/context/jsonImportedContext";
import { enableAutoScroll } from "@/lib/autoScroll";

const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
function applySystemTheme() {
  document.documentElement.classList.toggle("dark", systemTheme.matches);
  document.documentElement.style.colorScheme = systemTheme.matches ? "dark" : "light";
}
applySystemTheme();
systemTheme.addEventListener("change", applySystemTheme);
enableAutoScroll();

function AppBar() {
  const [zoom, setZoom] = useState(100);

  function changeZoom(percent: number) {
    window.desktop.setZoom(percent);
    setZoom(percent);
  }

  return (
    <header className="sticky top-0 z-40 flex items-center justify-between gap-2 border-b bg-card px-5 py-2.5">
      <div className="flex items-center gap-2 text-sm font-semibold tracking-tight">
        <img src="/vault-deduplicate.svg" alt="" width={32} height={32} />
        Vault Deduplicate
        <span className="text-xs font-normal tracking-normal text-muted-foreground">v{version}</span>
      </div>
      <div className="flex items-center text-muted-foreground" role="group" aria-label="Zoom">
        <Button variant="ghost" size="icon-sm" aria-label="Zoom out" disabled={zoom <= 60}
          onClick={() => changeZoom(zoom - 10)}><Minus /></Button>
        <Button variant="ghost" size="sm" className="w-14 text-xs tabular-nums" aria-label="Reset zoom"
          onClick={() => changeZoom(100)}>{zoom}%</Button>
        <Button variant="ghost" size="icon-sm" aria-label="Zoom in" disabled={zoom >= 150}
          onClick={() => changeZoom(zoom + 10)}><Plus /></Button>
      </div>
    </header>
  );
}

function Application() {
  const { hasUnexportedChanges, exportInProgress } = useJsonImported();
  const [confirmClose, setConfirmClose] = useState(false);
  const discarding = useRef(false);

  useEffect(() => {
    if (!hasUnexportedChanges && !exportInProgress) return;
    function onClose(event: BeforeUnloadEvent) {
      if (discarding.current) return;
      event.preventDefault();
      event.returnValue = false;
      if (!exportInProgress) setConfirmClose(true);
    }
    window.addEventListener("beforeunload", onClose);
    return () => window.removeEventListener("beforeunload", onClose);
  }, [hasUnexportedChanges, exportInProgress]);

  function discardAndClose() {
    if (exportInProgress) return;
    discarding.current = true;
    window.close();
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <AppBar />
      <App />
      <Dialog open={confirmClose} onOpenChange={setConfirmClose}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Discard unexported changes?</DialogTitle>
            <DialogDescription>
              Keep the app open to export your changes, or close and discard them.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Keep open</DialogClose>
            <Button variant="destructive" disabled={exportInProgress} onClick={discardAndClose}>
              Discard and close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <JsonImportedProvider>
      <Application />
    </JsonImportedProvider>
  </React.StrictMode>
);
