import type { VaultItem } from "@/lib/openInBitwarden";

// Search item names, usernames and URLs.
export function matchesSearch(
  item: VaultItem,
  search: string
): boolean {
  const query = search.trim().toLowerCase();

  if (!query) {
    return true;
  }

  function includesQuery(value: unknown): boolean {
    return typeof value === "string" && value.toLowerCase().includes(query);
  }

  const uris = item.login?.uris;
  return (
    includesQuery(item.name) ||
    includesQuery(item.login?.username) ||
    (Array.isArray(uris) && uris.some((entry) => includesQuery(entry?.uri)))
  );
}
