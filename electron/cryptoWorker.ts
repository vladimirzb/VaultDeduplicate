import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import type { CryptoRequest } from "./crypto.ts";
import { MAX_IMPORT_BYTES, MAX_PASSWORD_BYTES, MIN_EXPORT_PASSWORD_LENGTH, type Result } from "./vault.ts";

// The main thread checks the request before starting a fresh copy of this file in a worker.
export function runCryptoInWorker(request: CryptoRequest): Promise<Result<string>> {
  const { json, password, mode } = request;
  if (typeof json !== "string" || Buffer.byteLength(json) > MAX_IMPORT_BYTES) {
    return Promise.resolve({ ok: false, error: "Choose a vault no larger than 32 MiB." });
  }
  if (typeof password !== "string" || !password || Buffer.byteLength(password) > MAX_PASSWORD_BYTES) {
    return Promise.resolve({ ok: false, error: "Enter a password of at most 4096 bytes." });
  }
  if (mode === "encrypt" && (!password.trim() || Array.from(password).length < MIN_EXPORT_PASSWORD_LENGTH)) {
    return Promise.resolve({ ok: false, error: "Choose an export password of at least 15 characters." });
  }

  return new Promise((resolve) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: request });
    let result: Result<string> | undefined;
    worker.once("message", (message: Result<string>) => { result = message; });
    worker.once("error", () => { result = undefined; });
    worker.once("exit", (code) => {
      resolve(code === 0 && result ? result : { ok: false, error: "Unable to process this vault." });
    });
  });
}

// Only the worker loads the Bitwarden SDK. It returns one result and exits.
if (!isMainThread) {
  const { processVault } = await import("./crypto.ts");
  parentPort!.postMessage(processVault(workerData));
}
