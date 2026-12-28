import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareAutomaticJoin } from "../src/lib/vault/applyJoin.ts";
import { findDuplicates } from "../src/lib/vault/findDuplicates.ts";
import { summarizeJoin } from "../src/lib/vault/joinSummary.ts";

function login(name, credentials) {
  return {
    name, type: 1, revisionDate: "2025-01-01T00:00:00Z",
    login: { username: "demo", password: "synthetic", uris: [{ uri: "https://example.com", match: 0 }], ...credentials },
  };
}

function join(vault, options) {
  const sources = vault.items.slice(1).map((_, i) => ({ entryIndex: i + 1, uriIndexes: [0] }));
  return prepareAutomaticJoin(vault, findDuplicates(vault)[0], 0, sources, new Set(), options);
}

test("a literal passkey suffix cannot impersonate another login’s numbered key", () => {
  const key = credentialId => ({
    credentialId, keyValue: "synthetic", rpId: "example.com", keyType: "public-key",
    keyAlgorithm: "ECDSA", keyCurve: "P-256", counter: "0", discoverable: "true", creationDate: "2025-01-01T00:00:00Z",
  });
  const vault = { items: [
    login("Main"),
    login("Work", { fido2Credentials: [key("first"), key("second")] }),
    login("Work · Passkey 1", { fido2Credentials: [key("third")] }),
  ] };
  const labels = join(vault).passkeys.map(option => option.label);
  assert.equal(new Set(labels).size, 3);
  assert.ok(labels.includes("Work · Passkey 1 · Item 3"));
  const result = join(vault, { passkeys: new Map([["2:0", { action: "active" }]]) });
  const active = result.passkeys.find(option => option.action === "active");
  assert.equal(active.label, "Work · Passkey 1 · Item 3");
  assert.ok(result.newVault.items[0].login.fido2Credentials[0] === vault.items[2].login.fido2Credentials[0]);
  const summary = summarizeJoin(result).sources.find(source => source.transfers.length);
  assert.equal(summary.name, active.label);
});

test("an existing TOTP backup requires reuse and separate archive approval and never permits removal", () => {
  const vault = { items: [login("Main", { totp: "active" }), login("Source", { totp: "extra" })] };
  const save = { backupSources: new Map([[1, "first"]]) };
  const saved = join(vault, save).newVault;
  const reuse = { backupSources: new Map([[1, null]]) };
  const archiveApprovals = new Set([1]);
  assert.equal(join(saved).archiveChoices.size, 0);
  assert.throws(() => join(saved, { archiveApprovals }), /archive approval/i);
  assert.throws(() => join(saved, save), /TOTP backup/);
  const review = join(saved, reuse);
  assert.equal(review.archiveChoices.size, 1);
  assert.ok(review.totpBackups[0].selected && !review.totpBackups[0].fieldName);
  assert.ok(review.newVault === saved);
  assert.ok(join(saved, { ...reuse, action: "remove" }).newVault === saved);
  const archived = join(saved, { ...reuse, archiveApprovals });
  assert.ok(archived.newVault.items[0] === saved.items[0]);
  assert.ok(archived.newVault.items[1].archivedDate);
  assert.deepEqual(summarizeJoin(archived).sources, [
    { name: "Source", outcome: "archived", transfers: [], reused: ["TOTP uses existing backup"] },
  ]);
});

test("reuse rejects stale, non-backup and restricted TOTP matches", () => {
  const vault = { items: [login("Main", { totp: "active" }), login("Source", { totp: "extra" })] };
  const saved = join(vault, { backupSources: new Map([[1, "first"]]) }).newVault;
  const reuse = { backupSources: new Map([[1, null]]) };
  for (const change of [{ value: "extra " }, { name: "Other" }, { type: 0 }]) {
    const altered = structuredClone(saved);
    Object.assign(altered.items[0].fields[0], change);
    assert.throws(() => join(altered, reuse), /TOTP backup/);
  }
  saved.items[1].reprompt = 1;
  assert.throws(() => join(saved, reuse), /TOTP backup/);
});

test("sharing a saved TOTP key does not share archive approvals", () => {
  const vault = { items: [
    login("Main", { totp: "active" }), login("Phone", { totp: "shared" }), login("Laptop", { totp: "shared" }),
  ] };
  const saved = join(vault, { backupSources: new Map([[1, "first"]]) }).newVault;
  const result = join(saved, { backupSources: new Map([[1, null], [2, null]]), archiveApprovals: new Set([2]) });
  assert.equal(result.archiveChoices.size, 2);
  assert.equal(result.newVault.items[0].fields.length, 1);
  assert.deepEqual(result.archived.map(source => source.entry.index), [2]);
  assert.ok(result.newVault.items[1] === vault.items[1]);
});
