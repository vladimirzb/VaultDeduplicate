import React, { useEffect, useEffectEvent, useState } from "react";
import ReactDOM from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow, type CloseRequestedEvent } from "@tauri-apps/api/window";

import App from "./App";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { JsonImportedProvider, useJsonImported } from "@/context/jsonImportedContext";
import { enableAutoScroll } from "@/lib/autoScroll";

const MINIMUM_ZOOM = 60;
const MAXIMUM_ZOOM = 150;
const ZOOM_INCREMENT = 10;

// Detect and apply the system theme.
const systemTheme = window.matchMedia(
  "(prefers-color-scheme: dark)"
);

function applySystemTheme() {
  const isDark = systemTheme.matches;

  document.documentElement.classList.toggle("dark", isDark);

  document.documentElement.style.colorScheme =
    isDark ? "dark" : "light";
}

applySystemTheme();

systemTheme.addEventListener("change", applySystemTheme);

// Enable browser-style middle-click autoscrolling.
const cleanupAutoScroll = enableAutoScroll();

// Remove global listeners during Vite hot reload.
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    cleanupAutoScroll();
    systemTheme.removeEventListener("change", applySystemTheme);
  });
}

// Application wrapper with global zoom controls.
function Application() {
  const { hasUnexportedChanges, exportInProgress } = useJsonImported();
  const [zoom, setZoom] = useState(100);
  const [changingZoom, setChangingZoom] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  const handleCloseRequested = useEffectEvent((event: CloseRequestedEvent) => {
    if (exportInProgress || hasUnexportedChanges) {
      event.preventDefault();
      if (!exportInProgress) setConfirmClose(true);
    }
  });

  useEffect(() => {
    if (!isTauri()) return;

    let active = true;
    const listener = getCurrentWindow().onCloseRequested((event) => {
      if (active) {
        handleCloseRequested(event);
      } else {
        event.preventDefault();
      }
    });
    void listener.catch(() => {
      if (active) alert("Unable to initialize the window close guard.");
    });

    return () => {
      active = false;
      void listener.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);

  async function discardAndClose() {
    if (exportInProgress) return;
    setConfirmClose(false);
    try {
      await getCurrentWindow().destroy();
    } catch {
      alert("Unable to close the application.");
    }
  }

  // Change the zoom of the entire Tauri WebView.
  async function changeZoom(newZoom: number) {
    if (changingZoom) {
      return;
    }

    const clampedZoom = Math.min(
      MAXIMUM_ZOOM,
      Math.max(MINIMUM_ZOOM, newZoom)
    );

    setChangingZoom(true);

    try {
      await getCurrentWebview().setZoom(clampedZoom / 100);

      setZoom(clampedZoom);
    } catch {
      alert("Unable to change application zoom");
    } finally {
      setChangingZoom(false);
    }
  }

  function zoomIn() {
    return changeZoom(zoom + ZOOM_INCREMENT);
  }

  function zoomOut() {
    return changeZoom(zoom - ZOOM_INCREMENT);
  }

  function resetZoom() {
    return changeZoom(100);
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">

      {/* Global zoom toolbar */}
      <header className="sticky top-0 z-40 flex items-center justify-end border-b bg-background px-4 py-2">
        <div className="flex items-center rounded-md border">
          <Button
            variant="ghost"
            size="sm"
            title="Zoom out"
            aria-label="Zoom out"
            disabled={changingZoom || zoom <= MINIMUM_ZOOM}
            onClick={zoomOut}
          >
            −
          </Button>

          <Button
            variant="ghost"
            size="sm"
            title="Reset zoom"
            aria-label="Reset zoom"
            className="min-w-16 tabular-nums"
            disabled={changingZoom}
            onClick={resetZoom}
          >
            {zoom}%
          </Button>

          <Button
            variant="ghost"
            size="sm"
            title="Zoom in"
            aria-label="Zoom in"
            disabled={changingZoom || zoom >= MAXIMUM_ZOOM}
            onClick={zoomIn}
          >
            +
          </Button>
        </div>
      </header>

      {/* Application content */}
      <div className="flex min-w-0 flex-1 flex-col [&>main]:min-h-0 [&>main]:flex-1">
        <App />
      </div>

      <Dialog open={confirmClose} onOpenChange={setConfirmClose}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Discard unexported changes?</DialogTitle>
            <DialogDescription>
              Keep the app open to export the current working vault, or close and discard it.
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

ReactDOM.createRoot(
  document.getElementById("root") as HTMLElement
).render(
  <React.StrictMode>
    <JsonImportedProvider>
      <Application />
    </JsonImportedProvider>
  </React.StrictMode>
);
