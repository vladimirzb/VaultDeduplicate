import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const appFiles = ["src/**/*.{ts,tsx}", "electron/**/*.{ts,cts}"];

export default defineConfig([
  globalIgnores(["dist/", "dist-ssr/", "release/", "**/release-artifacts/"]),
  {
    files: appFiles,
    extends: [js.configs.recommended, tseslint.configs.recommended],
    rules: {
      "max-lines": ["warn", 400],
      "max-depth": ["warn", 3],
      complexity: ["warn", 15],
    },
  },
  {
    files: appFiles,
    ignores: ["src/components/ui/**"],
    rules: {
      "no-nested-ternary": "error",
      "no-unneeded-ternary": ["error", { defaultAssignment: false }],
      "no-negated-condition": "warn",
      "no-else-return": "warn",
      "no-lonely-if": "warn",
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat.recommended],
  },
  {
    // The sandboxed preload loads Electron through CommonJS.
    files: ["electron/desktopBridge.cts"],
    rules: {
      "@typescript-eslint/no-require-imports": ["error", { allow: ["^electron$"] }],
    },
  },
]);
