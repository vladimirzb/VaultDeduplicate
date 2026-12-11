import { Worker } from "node:worker_threads";
import type { Operation } from "./crypto.js";
import { MAX_IMPORT_BYTES, MAX_PASSWORD_BYTES, MIN_EXPORT_PASSWORD_LENGTH, type Result } from "./vault.js";

// Each operation gets a fresh worker. No long-lived SDK instance holds the previous key.
export function runOperation(operation: Operation): Promise<Result<string>> {
  const { json, password, mode } = operation;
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
    const worker = new Worker(new URL("./worker.js", import.meta.url), { workerData: operation });
    let result: Result<string> | undefined;
    worker.once("message", (message: Result<string>) => { result = message; });
    worker.once("error", () => { result = undefined; });
    worker.once("exit", (code) => {
      resolve(code === 0 && result ? result : { ok: false, error: "Unable to process this vault." });
    });
  });
}
