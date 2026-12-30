import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import jsxA11y from "eslint-plugin-jsx-a11y-x";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const reactFiles = ["src/**/*.{ts,tsx}"];
const desktopFiles = ["electron/**/*.{ts,cts}"];
const appFiles = [...reactFiles, ...desktopFiles];
const shadcn = ["src/components/ui/**"];
const functionLines = { skipBlankLines: true, skipComments: true };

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
    ignores: shadcn,
    languageOptions: {
      parserOptions: { project: ["./tsconfig.json", "./tsconfig.electron.json"] },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": ["warn", { checkThenables: true }],
      "@typescript-eslint/no-misused-promises": "warn",
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "warn",
      "@typescript-eslint/consistent-type-imports": ["error", { disallowTypeAnnotations: false }],
      "no-duplicate-imports": ["error", { allowSeparateTypeImports: true }],
      eqeqeq: ["error", "always", { null: "ignore" }],
      "max-lines-per-function": ["warn", { max: 80, ...functionLines }],
      "max-params": ["warn", 4],
      "no-nested-ternary": "error",
      "no-unneeded-ternary": ["error", { defaultAssignment: false }],
      "no-negated-condition": "warn",
      "no-else-return": "warn",
      "no-lonely-if": "warn",
    },
  },
  {
    files: ["src/lib/**/*.ts", ...desktopFiles],
    rules: {
      "no-magic-numbers": ["warn", {
        ignore: [-1, 0, 1, 2],
        ignoreArrayIndexes: true,
        ignoreDefaultValues: true,
        enforceConst: true,
      }],
    },
  },
  {
    files: reactFiles,
    extends: [reactHooks.configs.flat.recommended],
  },
  {
    files: ["src/**/*.tsx"],
    ignores: shadcn,
    extends: [jsxA11y.configs.recommended],
    rules: {
      "max-lines-per-function": ["warn", { max: 150, ...functionLines }],
      "jsx-a11y-x/label-has-associated-control": ["error", {
        labelComponents: ["Label"],
        controlComponents: ["Checkbox", "Input", "RadioGroupItem"],
      }],
      // Named scroll regions need keyboard focus for arrow and Page Down scrolling.
      "jsx-a11y-x/no-noninteractive-tabindex": ["error", {
        roles: ["tabpanel", "region"],
        allowExpressionValues: true,
      }],
    },
  },
  {
    // The sandboxed preload loads Electron through CommonJS.
    files: ["electron/desktopBridge.cts"],
    rules: {
      "@typescript-eslint/no-require-imports": ["error", { allow: ["^electron$"] }],
    },
  },
]);
