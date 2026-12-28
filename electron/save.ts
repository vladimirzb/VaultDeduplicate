import { randomUUID } from "node:crypto";
import fs, { type FileHandle } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import type { Result } from "./vault.ts";

async function removeIncompleteExport(path: string, file: FileHandle) {
  // The picker destination may have been replaced while the write was in progress.
  const created = await file.stat({ bigint: true });
  const current = await fs.lstat(path, { bigint: true });
  if (!created.ino || created.dev !== current.dev || created.ino !== current.ino) return false;
  await fs.unlink(path);
  return true;
}

export async function saveEncrypted(path: string, encrypted: string): Promise<Result<boolean>> {
  if (extname(path).toLowerCase() !== ".json") {
    return { ok: false, error: "Choose a filename ending in .json." };
  }

  // A document portal may grant access to just one file, with no sibling files or hard links.
  const portal = process.platform === "linux" && /^\/run\/user\/\d+\/doc\//.test(path);
  const target = portal ? path : join(dirname(path), `.vault-deduplicate-${randomUUID()}.tmp`);
  let file: FileHandle | undefined;
  try {
    file = await fs.open(target, "wx", 0o600);
    await file.writeFile(encrypted);
    await file.sync();
    await file.close();
    if (!portal) await fs.link(target, path);
    return { ok: true, value: true };
  } catch (error) {
    if (file && portal && !await removeIncompleteExport(path, file).catch(() => false)) {
      return { ok: false, error: "Save failed. The selected file may be incomplete. Do not use it as a backup. Save again with a new filename." };
    }
    return { ok: false, error: (error as NodeJS.ErrnoException).code === "EEXIST"
      ? "A file already exists here. Choose a new filename."
      : "Unable to save the encrypted export. Choose another destination." };
  } finally {
    if (file) {
      if (file.fd !== -1) await file.close().catch(() => {});
      if (!portal) await fs.unlink(target).catch(() => {});
    }
  }
}
