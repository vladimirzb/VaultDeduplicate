import { randomUUID } from "node:crypto";
import { link, open, unlink, type FileHandle } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import type { Result } from "./vault.js";

async function writeAndSync(file: FileHandle, encrypted: string) {
  try {
    await file.writeFile(encrypted);
    await file.sync();
  } finally {
    await file.close();
  }
}

async function saveNewFile(path: string, encrypted: string) {
  // Document portals may grant access to just one file, with no sibling files or hard links.
  if (process.platform === "linux" && /^\/run\/user\/\d+\/doc\//.test(path)) {
    await writeAndSync(await open(path, "wx", 0o600), encrypted);
    return;
  }

  // Publish a fully written file, without replacing an existing file or symlink.
  const temp = join(dirname(path), `.vault-deduplicate-${randomUUID()}.tmp`);
  const file = await open(temp, "wx", 0o600);
  try {
    await writeAndSync(file, encrypted);
    await link(temp, path);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

export async function saveEncrypted(path: string, encrypted: string): Promise<Result<boolean>> {
  if (extname(path).toLowerCase() !== ".json") {
    return { ok: false, error: "Choose a filename ending in .json." };
  }
  try {
    await saveNewFile(path, encrypted);
    return { ok: true, value: true };
  } catch (error) {
    return { ok: false, error: (error as NodeJS.ErrnoException).code === "EEXIST"
      ? "A file already exists here. Choose a new filename."
      : "Unable to save the encrypted export. Choose another destination." };
  }
}
