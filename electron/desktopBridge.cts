const { contextBridge, ipcRenderer, webFrame }: typeof import("electron") = require("electron");
import type { Desktop } from "./vault.ts";

// Electron runs this preload before React starts. React calls these methods through window.desktop.
const desktop: Desktop = {
  decrypt: (json, password) => ipcRenderer.invoke("vault:decrypt", json, password),
  exportVault: (json, password) => ipcRenderer.invoke("vault:export", json, password),
  openItem: (id) => ipcRenderer.invoke("vault:open-item", id),
  setZoom(percent) {
    if (Number.isInteger(percent) && percent >= 60 && percent <= 150) {
      webFrame.setZoomFactor(percent / 100);
    }
  },
};

contextBridge.exposeInMainWorld("desktop", desktop);
