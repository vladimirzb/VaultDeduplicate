import assert from "node:assert/strict";
import { argon2Sync, createDecipheriv, createHash, createHmac } from "node:crypto";
import fs, { mkdtemp, readFile, readdir, rm, stat, symlink } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runCryptoInWorker } from "../electron/cryptoWorker.ts";
import { bitwardenURL, csp, entryURL, localAsset, restrictSession } from "../electron/windowSecurity.ts";
import { saveEncrypted } from "../electron/save.ts";
import { isDecryptedVault, missingExportFields } from "../electron/vault.ts";
import { readEncryptedBitwardenExport } from "../src/lib/openInBitwarden.ts";
import { findDuplicates } from "../src/lib/vault/findDuplicates.ts";
import { prepareAutomaticJoin } from "../src/lib/vault/applyJoin.ts";

const fixture = JSON.parse(await readFile(new URL("./fixtures/pbkdf2.json", import.meta.url), "utf8"));
const decrypt = (vault, password = "Synthetic import password") =>
  runCryptoInWorker({ mode: "decrypt", json: JSON.stringify(vault), password });
const encrypt = (vault, password = "Synthetic export password 🔑") =>
  runCryptoInWorker({ mode: "encrypt", json: JSON.stringify(vault), password });

test("opens the original PBKDF2 fixture with all item fields intact", async () => {
  const result = await decrypt(fixture);
  assert.equal(result.ok, true);
  const { items: [item] } = JSON.parse(result.value);
  assert.equal(item.name, "Synthetic login");
  assert.equal(item.notes, "Café Ω");
  assert.equal(item.syntheticMetadata.preserve, true);
});

test("joins both Bitwarden SDK fixtures and independently reads the encrypted results", async () => {
  for (const [type, name] of ["pbkdf2", "argon2id"].entries()) {
    const file = await readFile(new URL(`./fixtures/sdk-${name}.json`, import.meta.url), "utf8");
    const envelope = JSON.parse(file);
    assert.equal(envelope.kdfType, type);
    const opened = await decrypt(envelope, "Synthetic SDK export password");
    assert.ok(opened.ok);
    const vault = JSON.parse(opened.value);
    const [main, source] = vault.items;
    assert.equal(main.folderId, vault.folders[0].id);
    assert.equal(main.fields.length, 1);
    const joined = prepareAutomaticJoin(vault, findDuplicates(vault)[0], {
      mainIndex: 0, selections: [{ entryIndex: 1, uriIndexes: [0] }],
    });
    const output = await encrypt(joined.newVault, "New synthetic SDK password");
    assert.ok(output.ok);
    const saved = readExport(JSON.parse(output.value), "New synthetic SDK password");
    const { archivedDate } = saved.items[1];
    assert.equal(new Date(archivedDate).toISOString(), archivedDate);
    main.login.uris.push(...source.login.uris);
    const expected = { ...vault, items: [main, { ...source, archivedDate }] };
    assert.ok(isDeepStrictEqual(saved, expected), "Only the archive date and selected URLs should change");
    assert.equal(findDuplicates(saved).length, 0);
  }
});

test("rejects malformed Bitwarden records at both worker boundaries without exposing their values", async t => {
  const item = { type: 1, name: "Synthetic" };
  for (const invalid of [
    { login: { uris: [null] } }, { login: { fido2Credentials: [null] } },
    { login: { fido2Credentials: {} } }, { login: { fido2Credentials: [{ credentialId: 123 }] } },
    { login: { httpAuthenticationEnabled: "false" } }, { fields: [null] }, { fields: [{ value: {} }] },
    { passwordHistory: [null] }, { passwordHistory: [{ password: [] }] }, { collectionIds: [null] },
    { archivedDate: true },
  ]) assert.equal(isDecryptedVault({ items: [{ ...item, ...invalid }] }), false);
  assert.equal(isDecryptedVault({ items: [], collections: [null] }), false);
  assert.equal((await encrypt({ items: [], folders: [null] })).ok, false);
  const { PureCrypto } = await import("@bitwarden/sdk-internal");
  const { processVault } = await import("../electron/crypto.ts");
  t.mock.method(PureCrypto, "symmetric_decrypt_string", () => JSON.stringify({ items: [{ ...item, fields: [null] }] }));
  const result = processVault({ mode: "decrypt", json: JSON.stringify(fixture), password: "Synthetic test" });
  assert.equal(result.ok, false);
  assert.match(result.error, /item 1/);
  assert.doesNotMatch(result.error, /Synthetic/);
});

test("rejects duplicate JSON properties in envelopes and nested vault records without exposing names", async t => {
  const envelope = JSON.stringify(fixture);
  const duplicate = /duplicate JSON property names/;
  const file = new Blob([envelope.replace("{", '{"data":"discarded",')]);
  await assert.rejects(readEncryptedBitwardenExport(file), duplicate);
  const { PureCrypto } = await import("@bitwarden/sdk-internal");
  const { processVault } = await import("../electron/crypto.ts");
  const password = "Synthetic import password";
  let plaintext;
  t.mock.method(PureCrypto, "symmetric_decrypt_string", () => plaintext);
  for (const properties of [
    '"fields":[{"value":"private"}],"fields":[]',
    '"login":{"totp":"private","to\\u0074p":null}',
    '"login":{"uris":[{"uri":"private"}],"uris":[]}',
    '"login":{"fido2Credentials":[{"credentialId":"private"}],"fido2Credentials":[]}',
    '"metadata":[{"private":true,"private":false}]',
  ]) {
    plaintext = '{"items":[{"type":1,"name":"Synthetic",' + properties + '}]}';
    for (const result of [
      processVault({ mode: "decrypt", json: envelope, password }),
      processVault({ mode: "encrypt", json: plaintext, password }),
    ]) {
      assert.equal(result.ok, false);
      assert.match(result.error, duplicate);
      assert.doesNotMatch(result.error, /private|Synthetic|totp|fields|credentialId|uris/);
    }
  }
});

test("keeps repeated field names across array entries and JSON-like text inside strings", async () => {
  const fields = ["a:b", 'quote" : "test"', '\\":', "\\\\", '{"a":1,"a":2}'].map(value => ({ name: "Repeated", value }));
  const vault = { items: [{ type: 1, name: "Synthetic", fields, metadata: { 'a:"\\': "text" } }] };
  const password = "Synthetic export password";
  const saved = await encrypt(vault, password);
  assert.ok(saved.ok);
  const opened = await decrypt(JSON.parse(saved.value), password);
  assert.ok(opened.ok && isDeepStrictEqual(JSON.parse(opened.value).items, vault.items));
});

test("archive timestamps must be real dates on both import and export", async t => {
  const item = { type: 1, name: "Synthetic" };
  for (const archivedDate of [null, "2024-02-29T12:00:00Z", "2026-06-22T09:00:00.1234567-03:00"]) {
    assert.ok(isDecryptedVault({ items: [{ ...item, archivedDate }] }));
  }
  for (const archivedDate of ["", "invalid", "2026-01-01", "2026-02-30T00:00:00Z", "2026-03-01T25:00:00Z"]) {
    assert.ok(!isDecryptedVault({ items: [{ ...item, archivedDate }] }));
  }

  const vault = { items: [item, { ...item, archivedDate: "private invalid timestamp" }] };
  const { PureCrypto } = await import("@bitwarden/sdk-internal");
  const { processVault } = await import("../electron/crypto.ts");
  t.mock.method(PureCrypto, "symmetric_decrypt_string", () => JSON.stringify(vault));
  const opened = processVault({ mode: "decrypt", json: JSON.stringify(fixture), password: "Synthetic test" });
  for (const result of [opened, await encrypt(vault)]) {
    assert.equal(result.ok, false);
    assert.match(result.error, /archive date in item 2/i);
    assert.doesNotMatch(result.error, /Synthetic|private invalid timestamp/);
  }
});

test("rejects a wrong password, tampered ciphertext and unauthenticated formats", async () => {
  const failure = { ok: false, error: "Incorrect password or damaged export." };
  assert.deepEqual(await decrypt(fixture, "deliberately wrong"), failure);
  for (const key of ["data", "encKeyValidation_DO_NOT_EDIT"]) {
    const damaged = fixture[key].replace(/^(2\.)(.)/, (_, prefix, char) => prefix + (char === "a" ? "b" : "a"));
    assert.deepEqual(await decrypt({ ...fixture, [key]: damaged }), failure);
    assert.equal((await decrypt({ ...fixture, [key]: "0.unsafe" })).ok, false);
  }
});

test("rejects invalid or expensive KDF parameters before derivation", async () => {
  const argon = { kdfType: 1, kdfMemory: 64, kdfParallelism: 4, kdfIterations: 3 };
  for (const params of [
    { kdfType: 2 }, { kdfIterations: 0 }, { kdfIterations: 2_000_001 },
    { ...argon, kdfMemory: 257 }, { ...argon, kdfParallelism: 9 },
    { ...argon, kdfIterations: 11 }, { ...argon, kdfMemory: 256, kdfIterations: 5 },
    { ...argon, kdfMemory: -1 }, { ...argon, kdfParallelism: null },
  ]) {
    const result = await decrypt({ ...fixture, ...params });
    assert.equal(result.ok, false);
    assert.match(result.error, /key derivation/);
  }
});

test("checks IPC types, export password and nested fields", async () => {
  for (const password of ["", " ".repeat(15), "x".repeat(14), "é".repeat(2049), {}, null]) {
    assert.equal((await encrypt({ items: [] }, password)).ok, false);
  }
  assert.equal((await decrypt({ ...fixture, salt: "x".repeat(1025) })).ok, false);
  assert.equal((await decrypt({ ...fixture, passwordProtected: false })).ok, false);
  assert.equal((await encrypt({ items: [{}] })).ok, false);
  assert.equal((await encrypt({ items: [], encrypted: true })).ok, false);
  for (const json of [null, "invalid private data"]) {
    const result = await runCryptoInWorker({ mode: "decrypt", json, password: "test" });
    assert.equal(result.ok, false);
    assert.doesNotMatch(result.error, /private data/);
  }
});

// Verify the output independently of the SDK and the application's decryption path.
function readExport(envelope, password) {
  const { kdfIterations: passes, kdfMemory, kdfParallelism: parallelism } = envelope;
  const material = argon2Sync("argon2id", {
    message: Buffer.from(password),
    nonce: createHash("sha256").update(envelope.salt).digest(),
    parallelism, passes, memory: kdfMemory * 1024, tagLength: 32,
  });
  const expand = (label) => createHmac("sha256", material).update(label + "\x01").digest();
  function read(value) {
    assert.ok(value.startsWith("2."));
    const [iv, ciphertext, mac] = value.slice(2).split("|").map((part) => Buffer.from(part, "base64"));
    const expected = createHmac("sha256", expand("mac")).update(iv).update(ciphertext).digest();
    assert.deepEqual(mac, expected);
    const decipher = createDecipheriv("aes-256-cbc", expand("enc"), iv);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  }
  assert.match(read(envelope.encKeyValidation_DO_NOT_EDIT), /^[a-f0-9-]{36}$/);
  return JSON.parse(read(envelope.data));
}

test("the export notice lists only missing defaults and never includes folder data", () => {
  const vault = { items: [] };
  const folders = [{ name: "Synthetic" }];
  assert.deepEqual(missingExportFields(vault), { encrypted: false, folders: [] });
  assert.deepEqual(missingExportFields({ ...vault, folders }), { encrypted: false });
  assert.deepEqual(missingExportFields({ ...vault, encrypted: false }), { folders: [] });
  assert.deepEqual(missingExportFields({ ...vault, encrypted: false, folders }), {});
});

test("exports authenticated Argon2id envelopes with fresh salts and preserves unknown fields", async () => {
  const vault = { items: [{ name: "Private test", type: 1, x: { nested: true } }], extra: "Ω" };
  const expected = { ...vault, folders: [], encrypted: false };
  const password = "Synthetic export password 🔑";
  const result = await encrypt(vault, password);
  assert.equal(result.ok, true);
  assert.doesNotMatch(result.value, /Private test/);
  const envelope = JSON.parse(result.value);
  assert.equal(envelope.kdfType, 1);
  assert.deepEqual([envelope.kdfIterations, envelope.kdfMemory, envelope.kdfParallelism], [6, 32, 4]);
  assert.equal(Buffer.from(envelope.salt, "base64").length, 16);
  assert.notEqual(JSON.parse((await encrypt(vault)).value).salt, envelope.salt);
  assert.deepEqual(readExport(envelope, password), expected);
  assert.deepEqual(JSON.parse((await decrypt(envelope, password)).value), expected);
});

test("saves one complete private file and never overwrites another destination", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "vault-save-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "encrypted.json");
  const output = JSON.stringify(fixture);
  assert.equal((await saveEncrypted(join(dir, "wrong.txt"), output)).ok, false);
  assert.deepEqual(await saveEncrypted(path, output), { ok: true, value: true });
  assert.match((await saveEncrypted(path, "other")).error, /already exists/);
  assert.deepEqual(await readdir(dir), ["encrypted.json"]);
  if (process.platform !== "win32") {
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    const link = join(dir, "link.json");
    await symlink(path, link);
    assert.equal((await saveEncrypted(link, "other")).ok, false);
  }
  assert.equal(await readFile(path, "utf8"), output);
});

test("a failed portal export warns about incomplete data and never unlinks the destination", { skip: process.platform !== "linux" }, async t => {
  const dir = await mkdtemp(join(tmpdir(), "vault-portal-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const portal = "/run/user/1000/doc/synthetic/vault.json";
  const path = join(dir, "vault.json");
  const { open, unlink } = fs;
  let failure;
  t.mock.method(fs, "open", async (name, flags, mode) => {
    if (name !== portal) return open(name, flags, mode);
    const file = await open(path, flags, mode);
    if (failure === "write") {
      t.mock.method(file, "writeFile", async () => {
        await file.write("partial");
        throw new Error("Disk full");
      });
    } else if (failure === "close") {
      const close = file.close.bind(file);
      t.mock.method(file, "close", async () => {
        await close();
        throw new Error("Close failed");
      });
    } else if (failure) {
      t.mock.method(file, "sync", async () => {
        if (failure === "replaced") {
          await unlink(path);
          await fs.writeFile(path, "replacement");
        }
        throw new Error("Sync failed");
      });
    }
    return file;
  });
  const cleanup = t.mock.method(fs, "unlink", async () => {});
  for (const [stage, expected] of Object.entries({ write: "partial", sync: "data", close: "data", replaced: "replacement" })) {
    failure = stage;
    assert.match((await saveEncrypted(portal, "data")).error, /incomplete.*new filename/);
    assert.match((await saveEncrypted(portal, "data")).error, /already exists/);
    assert.equal(cleanup.mock.callCount(), 0);
    assert.equal(await readFile(path, "utf8"), expected);
    await unlink(path);
  }
  failure = "";
  assert.equal((await saveEncrypted(portal, "data")).ok, true);
  assert.equal(await readFile(path, "utf8"), "data");
});

test("the vault window cannot request clipboard access", () => {
  const contents = { getURL: () => entryURL };
  let check, request;
  restrictSession({
    setPermissionCheckHandler(handler) { check = handler; },
    setPermissionRequestHandler(handler) { request = handler; },
    on() {}, webRequest: { onBeforeRequest() {} }, protocol: { handle() {} },
  }, ".");
  for (const permission of ["clipboard-read", "clipboard-sanitized-write"]) {
    assert.equal(check(contents, permission), false);
    let granted;
    request(contents, permission, value => { granted = value; }, { isMainFrame: true });
    assert.equal(granted, false);
  }
});

test("allowlists local UI assets and exact Bitwarden item IDs only", () => {
  assert.match(csp, /connect-src 'none'/);
  assert.equal(localAsset(entryURL).path, "index.html");
  assert.equal(localAsset("vault://app/assets/index-123.js").mime, "text/javascript; charset=utf-8");
  for (const url of [
    "https://example.com", "file:///private", "vault://other/index.html",
    "vault://app/assets/../main.js", "vault://app/assets/%2e%2e%2fmain.js",
    "vault://app/desktopBridge.cjs", "vault://app/electron/desktopBridge.cts",
    "vault://app/electron/main.ts", "vault://app/index.html?url=https://example.com",
  ]) assert.equal(localAsset(url), undefined);
  const id = "00000000-0000-4000-8000-000000000001";
  assert.equal(bitwardenURL(id), "https://vault.bitwarden.com/#/vault?itemId=" + id + "&action=view");
  for (const input of [id + "&action=edit", "javascript:alert(1)", null, {}, [id], id + "\n"]) {
    assert.equal(bitwardenURL(input), undefined);
  }
});

test("rejects numeric metadata that would silently change on export", async () => {
  const password = "Synthetic numeric test";
  const request = number => runCryptoInWorker({
    mode: "encrypt", password,
    json: `{"items":[{"type":1,"name":"Synthetic","future":{"id":${number}}}]}`,
  });
  for (const token of ["9007199254740993", "-9007199254740993", "1.234567890123456789", "1e999", "1e-999"]) {
    const result = await request(token);
    assert.equal(result.ok, false);
    assert.match(result.error, /number.*preserved/);
    assert.ok(!result.error.includes(token));
  }
  const valid = await request('[9007199254740991,1.20,12e-1,0.000001,"9007199254740993"]');
  assert.equal(valid.ok, true);
  const reopened = await decrypt(JSON.parse(valid.value), password);
  assert.equal(reopened.ok, true);
  assert.deepEqual(JSON.parse(reopened.value).items[0].future.id, [
    Number.MAX_SAFE_INTEGER, 1.2, 1.2, 0.000001, "9007199254740993",
  ]);
});

test("checks the plaintext number tokens on import before returning a vault to React", async t => {
  const { PureCrypto } = await import("@bitwarden/sdk-internal");
  const { processVault } = await import("../electron/crypto.ts");
  // Simulate an external exporter that can write larger integer IDs than JavaScript.
  t.mock.method(PureCrypto, "symmetric_decrypt_string", () =>
    '{"items":[{"name":"Synthetic","type":1,"metadata":[9007199254740993]}]}');
  const result = processVault({ mode: "decrypt", json: JSON.stringify(fixture), password: "Synthetic test" });
  assert.equal(result.ok, false);
  assert.match(result.error, /number.*preserved/);
  assert.doesNotMatch(result.error, /9007199254740993|Synthetic/);
});
