import type { Preview } from "@storybook/react-vite";
import "../src/App.css";

export default {
  parameters: { layout: "centered", backgrounds: { disable: true } },
  globalTypes: {
    theme: { toolbar: { icon: "paintbrush", items: ["light", "dark"], dynamicTitle: true } },
  },
  initialGlobals: { theme: "light" },
  beforeEach({ globals }) {
    document.documentElement.classList.toggle("dark", globals.theme === "dark");
  },
} satisfies Preview;
