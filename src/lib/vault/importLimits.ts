import type { DecryptedVault } from "@/lib/openInBitwarden";

// https://bitwarden.com/help/import-data/#file-limits
export function importLimitWarnings(vault: DecryptedVault): string[] {
  let folderLinks = 0;
  let sharedLinks = 0;
  for (const item of vault.items) {
    if (item.folderId) folderLinks++;
    sharedLinks += item.collectionIds?.length ?? 0;
  }

  const warnings: string[] = [];
  function check(label: string, count: number, limit: number) {
    if (count > limit) {
      warnings.push(`${count.toLocaleString("en-US")} ${label} (limit ${limit.toLocaleString("en-US")})`);
    }
  }
  check("items", vault.items.length, 40_000);
  check("folders", vault.folders?.length ?? 0, 2_000);
  check("shared folders", vault.collections?.length ?? 0, 2_000);
  check("item-folder relationships", folderLinks, 7_000);
  check("item-shared folder relationships", sharedLinks, 80_000);
  return warnings;
}
