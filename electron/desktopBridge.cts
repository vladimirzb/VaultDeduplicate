const { contextBridge, ipcRenderer, webFrame }: typeof import("electron") = require("electron");
import type { Desktop } from "./vault.ts";

const zoomPercent = { min: 60, normal: 100, max: 150 };

// Electron runs this preload before React starts. React calls these methods through window.desktop.
const desktop: Desktop = {
  decrypt: (json, password) => ipcRenderer.invoke("vault:decrypt", json, password),
  exportVault: (json, password) => ipcRenderer.invoke("vault:export", json, password),
  openItem: (id) => ipcRenderer.invoke("vault:open-item", id),
  setZoom(percent) {
    if (Number.isInteger(percent) && percent >= zoomPercent.min && percent <= zoomPercent.max) {
      webFrame.setZoomFactor(percent / zoomPercent.normal);
    }
  },
};

contextBridge.exposeInMainWorld("desktop", desktop);
