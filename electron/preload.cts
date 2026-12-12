import { contextBridge, ipcRenderer, webFrame } from "electron";
import type { Desktop } from "./vault.js";

// Sandboxed preloads can only require a limited subset of Electron and Node APIs.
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
