// Mask the whole userinfo, including unescaped @ characters. Never change the stored URL.
export function maskUrlCredentials(uri: string): string | undefined {
  if (!uri.includes("@")) return;
  const text = uri.trim().replace(/[\t\r\n]/g, "");
  // Cover scheme-less addresses and URLs nested in redirects.
  const credentials = /(^[/\\]*|:[/\\]+|[/\\]{2})[^/\\?#]+@/g;
  if (credentials.test(text)) return text.replace(credentials, "$1••••••••@");
}
