import { join } from "node:path";
import {
  app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, shell,
  type IpcMainInvokeEvent,
} from "electron";
import { runCryptoInWorker } from "./cryptoWorker.ts";
import { bitwardenURL, entryURL, restrictSession } from "./windowSecurity.ts";
import { saveEncrypted } from "./save.ts";
import type { Result } from "./vault.ts";

// Electron runs this file first. Configure the sandbox and local protocol before the app is ready.
if (app.isPackaged) {
  // Chromium's debugging endpoint is separate from Node's inspector fuse.
  app.commandLine.removeSwitch("remote-debugging-port");
  app.commandLine.removeSwitch("remote-debugging-pipe");
}
app.enableSandbox();
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-component-update");
app.commandLine.appendSwitch("disable-sync");
protocol.registerSchemesAsPrivileged([
  { scheme: "vault", privileges: { standard: true, secure: true } },
]);

const smokeTest = app.isPackaged && app.commandLine.hasSwitch("smoke-test");

async function startApp() {
  Menu.setApplicationMenu(null);
  const profile = session.fromPartition("vault", { cache: false });
  const dist = join(app.getAppPath(), "dist");
  restrictSession(profile, dist);
  const win = new BrowserWindow({
    width: 1100, height: 800, minWidth: 600, minHeight: 400,
    title: "Vault Deduplicate",
    icon: join(app.getAppPath(), "build", "icon.png"),
    show: false,
    webPreferences: {
      session: profile,
      preload: join(dist, "desktopBridge.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      devTools: !app.isPackaged,
      spellcheck: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.on("will-frame-navigate", (event) => event.preventDefault());
  registerDesktopCommands(win);
  win.once("ready-to-show", () => win.show());
  await win.loadURL(entryURL);
  if (smokeTest) {
    // Exercise the packaged renderer and worker without enabling a debugging port.
    const result = await runCryptoInWorker({ mode: "encrypt", json: '{"items":[]}', password: "Synthetic smoke test" });
    const ready = await win.webContents.executeJavaScript(
      `typeof window.desktop?.decrypt === "function" && !!document.querySelector('input[type="file"]')`
    );
    app.exit(ready && result.ok ? 0 : 1);
  }
}

app.whenReady().then(startApp).catch(() => {
  if (!smokeTest) dialog.showErrorBox("Vault Deduplicate", "Unable to load the application.");
  app.exit(1);
});

app.on("window-all-closed", () => smokeTest ? app.exit(1) : app.quit());

function registerDesktopCommands(win: BrowserWindow) {
  let busy = false;
  function trusted(event: IpcMainInvokeEvent) {
    return !win.isDestroyed() && event.sender === win.webContents &&
      event.senderFrame === win.webContents.mainFrame && event.senderFrame.url === entryURL;
  }

  async function exclusive<T>(event: IpcMainInvokeEvent, run: () => Promise<Result<T>>): Promise<Result<T>> {
    if (!trusted(event)) return { ok: false, error: "Invalid request." };
    if (busy) return { ok: false, error: "Another vault operation is in progress." };
    busy = true;
    try {
      return await run();
    } catch {
      return { ok: false, error: "Unable to complete this operation." };
    } finally {
      busy = false;
    }
  }

  win.on("close", (event) => {
    if (busy) event.preventDefault();
  });

  ipcMain.handle("vault:decrypt", (event, json, password) =>
    exclusive(event, () => runCryptoInWorker({ mode: "decrypt", json, password })));

  ipcMain.handle("vault:export", (event, json, password) =>
    exclusive<boolean>(event, async () => {
      const result = await runCryptoInWorker({ mode: "encrypt", json, password });
      if (!result.ok) return result;
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: "Save encrypted Bitwarden export",
        defaultPath: `vault-deduplicated-${Date.now()}.json`,
        filters: [{ name: "Bitwarden JSON", extensions: ["json"] }],
      });
      if (canceled || !filePath) return { ok: true, value: false };
      return saveEncrypted(filePath, result.value);
    }));

  ipcMain.handle("vault:open-item", async (event, id) => {
    const url = bitwardenURL(id);
    if (!url) return false;
    const result = await exclusive(event, async () => {
      const { response } = await dialog.showMessageBox(win, {
        type: "question",
        message: "Open this item in Bitwarden?",
        detail: "Your default browser will open vault.bitwarden.com with the selected item ID.",
        buttons: ["Cancel", "Open in browser"],
        defaultId: 0,
        cancelId: 0,
      });
      if (response === 1) await shell.openExternal(url);
      return { ok: true, value: true };
    });
    return result.ok;
  });
}
