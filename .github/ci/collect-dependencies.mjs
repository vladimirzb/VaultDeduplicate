import fs from "node:fs";
import path from "node:path";
import { build } from "vite";

const root = path.resolve("node_modules");
const output = path.join(process.env.RUNNER_TEMP, "source-tree", "npm-package-sources");
const notices = fs.readFileSync("THIRD_PARTY_NOTICES.md", "utf8");
const packages = new Set([
  "tailwindcss", "tw-animate-css", "shadcn", "@fontsource-variable/geist",
].map(name => path.join(root, name)));
const buildResult = await build({
  logLevel: "silent", build: { write: false, reportCompressedSize: false },
});
for (const result of [buildResult].flat()) {
  for (const chunk of result.output) {
    if (chunk.type !== "chunk") continue;
    for (const [file, module] of Object.entries(chunk.modules)) {
      if (!module.renderedLength || !file.startsWith(root + "/")) continue;
      const separator = "/node_modules/";
      const offset = file.lastIndexOf(separator) + separator.length;
      const name = file.slice(offset).match(/^((?:@[^/]+\/)?[^/]+)/)?.[1];
      if (name) packages.add(file.slice(0, offset) + name);
    }
  }
}
for (const directory of packages) {
  const pkg = JSON.parse(fs.readFileSync(path.join(directory, "package.json"), "utf8"));
  if (!notices.includes(`${pkg.name} ${pkg.version} (`)) {
    throw new Error(`Review the frontend notices for ${pkg.name} ${pkg.version}`);
  }
  fs.cpSync(directory, path.join(output, path.relative(root, directory)), {
    recursive: true,
    filter: source => source === directory || path.basename(source) !== "node_modules",
  });
}

// Include all locked dependencies in the inventory, including build tools.
const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
const rows = ["Ecosystem\tPackage\tVersion\tDeclared license\tRegistry or upstream"];
for (const [name, info] of Object.entries(lock.packages)) {
  if (name) rows.push(["npm", info.name ?? name.split("node_modules/").at(-1),
    info.version, info.license ?? "Review required", info.resolved].join("\t"));
}
fs.writeFileSync("release-artifacts/THIRD_PARTY_LOCKED_COMPONENTS.tsv", rows.join("\n") + "\n");
