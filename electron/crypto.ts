import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { PureCrypto, type Kdf } from "@bitwarden/sdk-internal";
import {
  isEncryptedBitwardenVault, missingExportFields, parseVaultJson, VaultJsonError, vaultStructureError,
  type BitwardenVault, type DecryptedVault, type Result,
} from "./vault.ts";

const exportParams = { iterations: 6, memory: 32, parallelism: 4 };
const maxArgon2 = { iterations: 10, memoryMiB: 256, parallelism: 8, miBPasses: 1024 };
const maxPbkdf2Iterations = 2_000_000;
const maxSaltBytes = 1024;
const maxValidationBytes = 4096;
const exportSaltBytes = 16;
const keyBlockBytes = 32;

function importKdf(vault: BitwardenVault): Kdf | undefined {
  const { kdfType, kdfIterations: iterations, kdfMemory: memory, kdfParallelism: parallelism } = vault;
  if (iterations < 1) return;
  if (kdfType === 0 && iterations <= maxPbkdf2Iterations) return { pBKDF2: { iterations } };
  if (kdfType === 1 && iterations <= maxArgon2.iterations &&
      memory && memory > 0 && memory <= maxArgon2.memoryMiB &&
      parallelism && parallelism > 0 && parallelism <= maxArgon2.parallelism &&
      memory * iterations <= maxArgon2.miBPasses) {
    return { argon2id: { iterations, memory, parallelism } };
  }
}

// Bitwarden uses the literal salt text and two single-block HKDF-Expand outputs.
function withKey<T>(password: string, salt: string, kdf: Kdf, use: (key: Buffer) => T): T {
  const bytes = Buffer.from(password, "utf8");
  const key = Buffer.alloc(2 * keyBlockBytes);
  let material: Uint8Array | undefined;
  try {
    material = PureCrypto.derive_kdf_material(bytes, Buffer.from(salt, "utf8"), kdf);
    for (const [offset, label] of [[0, "enc"], [keyBlockBytes, "mac"]] as const) {
      const block = createHmac("sha256", material).update(label).update(Buffer.of(1)).digest();
      block.copy(key, offset);
      block.fill(0);
    }
    return use(key);
  } finally {
    bytes.fill(0);
    material?.fill(0);
    key.fill(0);
  }
}

function decrypt(vault: unknown, password: string): Result<string> {
  if (!isEncryptedBitwardenVault(vault) || Buffer.byteLength(vault.salt) > maxSaltBytes ||
      Buffer.byteLength(vault.encKeyValidation_DO_NOT_EDIT) > maxValidationBytes ||
      !vault.encKeyValidation_DO_NOT_EDIT.startsWith("2.") || !vault.data.startsWith("2.")) {
    return { ok: false, error: "Choose a password-protected Bitwarden JSON export." };
  }
  const kdf = importKdf(vault);
  if (!kdf) return { ok: false, error: "Unsupported key derivation settings or import limits exceeded." };

  return withKey<Result<string>>(password, vault.salt, kdf, (key) => {
    PureCrypto.symmetric_decrypt_string(vault.encKeyValidation_DO_NOT_EDIT, key);
    const plaintext = PureCrypto.symmetric_decrypt_string(vault.data, key);
    const error = vaultStructureError(parseVaultJson(plaintext));
    if (error) return { ok: false, error };
    return { ok: true, value: plaintext };
  });
}

function encrypt(value: unknown, password: string): Result<string> {
  const error = vaultStructureError(value);
  if (error) return { ok: false, error };
  const vault = value as DecryptedVault;
  const salt = randomBytes(exportSaltBytes).toString("base64");
  const plaintext = JSON.stringify({ ...vault, ...missingExportFields(vault) });
  const envelope = withKey<BitwardenVault>(password, salt, { argon2id: exportParams }, (key) => ({
    encrypted: true,
    passwordProtected: true,
    salt,
    kdfType: 1,
    kdfIterations: exportParams.iterations,
    kdfMemory: exportParams.memory,
    kdfParallelism: exportParams.parallelism,
    encKeyValidation_DO_NOT_EDIT: PureCrypto.symmetric_encrypt_string(randomUUID(), key),
    data: PureCrypto.symmetric_encrypt_string(plaintext, key),
  }));
  if (!envelope.data.startsWith("2.") || !envelope.encKeyValidation_DO_NOT_EDIT.startsWith("2.")) {
    return { ok: false, error: "Unsupported encryption format." };
  }
  return { ok: true, value: JSON.stringify(envelope, null, 2) + "\n" };
}

export type CryptoRequest = { mode: "decrypt" | "encrypt"; json: string; password: string };

export function processVault({ mode, json, password }: CryptoRequest): Result<string> {
  try {
    const vault = parseVaultJson(json);
    return mode === "decrypt" ? decrypt(vault, password) : encrypt(vault, password);
  } catch (error) {
    if (error instanceof VaultJsonError) return { ok: false, error: error.message };
    // Never send parser or SDK diagnostics containing vault data across IPC.
    return { ok: false, error: mode === "decrypt"
      ? "Incorrect password or damaged export."
      : "Unable to encrypt this vault." };
  }
}
