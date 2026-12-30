import type { DecryptedVault } from "@/lib/openInBitwarden";

// https://bitwarden.com/help/import-data/#file-limits
const limits = { items: 40_000, folders: 2_000, sharedFolders: 2_000, folderLinks: 7_000, sharedLinks: 80_000 };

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
  check("items", vault.items.length, limits.items);
  check("folders", vault.folders?.length ?? 0, limits.folders);
  check("shared folders", vault.collections?.length ?? 0, limits.sharedFolders);
  check("item-folder relationships", folderLinks, limits.folderLinks);
  check("item-shared folder relationships", sharedLinks, limits.sharedLinks);
  return warnings;
}
