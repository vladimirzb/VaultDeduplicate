import { isValidId } from "./vault.js";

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
