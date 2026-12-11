import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import electron from "electron/package.json" with { type: "json" };

// Some editors pass their own Electron process mode to the integrated terminal.
delete process.env.ELECTRON_RUN_AS_NODE;

if (existsSync("/run/current-system/nixos-version") && !process.env.ELECTRON_OVERRIDE_DIST_PATH) {
  // NixOS packages Electron with the GTK and other library paths it needs.
  const [major] = electron.version.split(".");
  const path = execFileSync("nix-build", ["<nixpkgs>", "-A", `electron_${major}`, "--no-out-link"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();
  process.env.ELECTRON_OVERRIDE_DIST_PATH = `${path}/bin`;
}

// Load the CLI after setting the environment so it resolves the right executable.
await import("electron/cli.js");
