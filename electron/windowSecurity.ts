import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Session } from "electron";
import { isValidId } from "./vault.ts";

export const entryURL = "vault://app/index.html";
export const csp = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "font-src 'self'", "img-src 'self' data:", "connect-src 'none'",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join("; ");

const types: Record<string, string> = {
  html: "text/html; charset=utf-8",
  svg: "image/svg+xml",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  woff2: "font/woff2",
};

// No filesystem paths, query parameters, percent escapes, or remote origins.
export function localAsset(url: string) {
  const match = /^vault:\/\/app\/(index\.html|vault-deduplicate\.svg|assets\/[\w.-]+\.(?:js|css|woff2))$/.exec(url);
  if (!match) return;
  const path = match[1];
  return { path, mime: types[path.slice(path.lastIndexOf(".") + 1)] };
}

export function bitwardenURL(id: unknown) {
  if (isValidId(id)) return `https://vault.bitwarden.com/#/vault?itemId=${id}&action=view`;
}

export function restrictSession(profile: Session, uiDirectory: string) {
  // Manual joins copy selected URLs. Never grant clipboard read access.
  profile.setPermissionCheckHandler((contents, permission) =>
    permission === "clipboard-sanitized-write" && contents?.getURL() === entryURL);
  profile.setPermissionRequestHandler((contents, permission, respond, details) =>
    respond(permission === "clipboard-sanitized-write" && details.isMainFrame && contents.getURL() === entryURL));
  profile.on("will-download", (event) => event.preventDefault());
  profile.webRequest.onBeforeRequest(({ url }, respond) => respond({ cancel: !localAsset(url) }));
  profile.protocol.handle("vault", async (request) => {
    const asset = localAsset(request.url);
    if (!asset || request.method !== "GET") return new Response(null, { status: 403 });
    try {
      const data = await readFile(join(uiDirectory, asset.path));
      return new Response(data, { headers: {
        "Content-Type": asset.mime,
        "Content-Security-Policy": csp,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      } });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}
