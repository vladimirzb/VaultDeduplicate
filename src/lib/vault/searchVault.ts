import type { VaultItem } from "@/lib/openInBitwarden";

// Search item names, usernames and URLs.
export function matchesSearch(
  item: VaultItem,
  search: string,
  displayName: string
): boolean {
  const query = search.trim().toLowerCase();

  if (!query) {
    return true;
  }

  // A label pasted from Progress must not match Item 20 when looking for Item 2.
  if (/(?:^| · )item [1-9]\d*$/.test(query)) return displayName.toLowerCase() === query;

  function includesQuery(value: unknown): boolean {
    return typeof value === "string" && value.toLowerCase().includes(query);
  }

  const uris = item.login?.uris;
  return (
    includesQuery(displayName) ||
    includesQuery(item.name) ||
    includesQuery(item.login?.username) ||
    (Array.isArray(uris) && uris.some((entry) => includesQuery(entry?.uri)))
  );
}
