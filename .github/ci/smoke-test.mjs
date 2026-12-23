import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const executable = {
  darwin: "mac-universal/Vault Deduplicate.app/Contents/MacOS/Vault Deduplicate",
  linux: "linux-unpacked/vault-deduplicate",
  win32: "win-unpacked/Vault Deduplicate.exe",
}[process.platform];

const profile = mkdtempSync(join(tmpdir(), "vault-smoke-"));
try {
  execFileSync(join("release", executable), ["--smoke-test", `--user-data-dir=${profile}`], {
    stdio: "inherit", timeout: 45_000, killSignal: "SIGKILL",
  });
} finally {
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
}
