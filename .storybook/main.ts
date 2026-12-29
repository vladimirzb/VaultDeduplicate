import type { StorybookConfig } from "@storybook/react-vite";

export default {
  framework: "@storybook/react-vite",
  stories: ["../src/components/**/*.stories.@(ts|tsx)"],
  viteFinal(config) {
    // Only serve preview dependencies. Local vault exports may sit beside src/.
    config.server ??= {};
    config.server.fs = { ...config.server.fs, allow: ["src", "electron/vault.ts", "node_modules"] };
    return config;
  },
} satisfies StorybookConfig;
