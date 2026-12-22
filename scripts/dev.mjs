import "./electronEnvironment.mjs";

// Load the CLI after setting the environment so it resolves the right executable.
await import("electron/cli.js");
