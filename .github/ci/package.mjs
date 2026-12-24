import { execFileSync } from "node:child_process";
import { appendFileSync, globSync, lstatSync } from "node:fs";

const windows = ["WIN_CSC_LINK", "WIN_CSC_KEY_PASSWORD"];
const mac = ["CSC_LINK", "CSC_KEY_PASSWORD", "APPLE_ID", "APPLE_TEAM_ID", "APPLE_APP_SPECIFIC_PASSWORD"];

export function signingArgs(platform, env) {
  const keys = platform === "win32" ? windows : platform === "darwin" ? mac : [];
  if (!keys.some(key => env[key])) return [];
  for (const key of keys) {
    if (!env[key]?.trim()) throw new Error(`Missing signing credential ${key}`);
  }
  const args = ["-c.forceCodeSigning=true"];
  if (platform === "darwin") args.push(`-c.mac.identity=${env.APPLE_TEAM_ID}`, "-c.mac.notarize=true");
  return args;
}

export function checkInstallers(patterns, cwd = process.cwd()) {
  if (!patterns?.trim()) throw new Error("No installer patterns configured");
  for (const pattern of patterns.trim().split(/\r?\n/)) {
    const files = globSync(pattern, { cwd });
    const file = files.length === 1 && lstatSync(`${cwd}/${files[0]}`);
    if (!file || !file.isFile() || !file.size) {
      throw new Error(`Expected exactly one nonempty installer matching ${pattern}`);
    }
  }
}

if (import.meta.main) {
  const env = process.env;
  const args = signingArgs(process.platform, env);
  // electron-builder distinguishes absent credentials from empty strings.
  for (const key of [...windows, ...mac]) if (!env[key]) delete env[key];
  execFileSync(process.execPath, [env.npm_execpath, "run", "package:desktop", "--", process.argv[2], ...args], {
    stdio: "inherit",
  });
  checkInstallers(env.INSTALLERS);
  if (args.length) appendFileSync(env.GITHUB_OUTPUT, "signed=true\n");
}
