import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareAutomaticJoin } from "../src/lib/vault/applyJoin.ts";
import { comparisonRows } from "../src/lib/vault/compareLogins.ts";
import { findDuplicates, selectedLoginGroup } from "../src/lib/vault/findDuplicates.ts";
import { generateJoinPlan, getUrlKey, prepareManualReview } from "../src/lib/vault/joinDuplicates.ts";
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

test("TOTP labels follow the entire group when the kept login changes or another key is ignored", () => {
  const vault = { items: ["one", "two", "three", "two", " ", null].map((totp, i) => login("Login " + i, { totp })) };
  for (const group of [findDuplicates(vault)[0], selectedLoginGroup(vault, [2, 1, 0, 3, 4, 5])]) {
    const labels = comparisonRows(group, false).find(row => row.name === "TOTP").cells.map(([cell]) => cell.label);
    assert.deepEqual(labels, ["Key 1", "Key 2", "Key 3", "Key 2", "Invalid", "—"]);
    const kept = group.entries[2].index;
    const sources = [3, 1].map(entryIndex => ({ entryIndex, uriIndexes: [0] }));
    const { plan } = prepareAutomaticJoin(vault, group, kept, sources);
    assert.equal(plan.main.totpLabel, "Key 3");
    assert.deepEqual(plan.sources.map(source => source.entry.totpLabel), ["Key 2", "Key 2"]);
  }
});

test("a shared active TOTP explains field approval and manual review still uses the original empty slot", () => {
  const vault = { items: [
    login("Main"), login("Phone", { totp: "shared" }), login("Laptop", { totp: "shared" }),
  ] };
  vault.items[2].fields = [{ name: "Sample", type: 0, value: "synthetic" }];
  const fromPhone = join(vault, { totp: { sourceIndex: 1 } });
  assert.match(fromPhone.customFields.get(fromPhone.plan.sources[1]).blocked, /active TOTP source/);
  const fromLaptop = join(vault, { totp: { sourceIndex: 2 } });
  assert.equal(fromLaptop.newVault.items[0].fields.length, 1);
  const manual = generateJoinPlan(findDuplicates(fromLaptop.newVault)[0], 0, [{ entryIndex: 1, uriIndexes: [0] }], "manual");
  assert.equal(manual.main.totpLabel, "None");
});

test("a website copied by an earlier join cannot qualify either login for a passkey", () => {
  const key = {
    credentialId: "work", keyValue: "synthetic", rpId: "work.example.com", keyType: "public-key",
    keyAlgorithm: "ECDSA", keyCurve: "P-256", counter: "0", discoverable: "true", creationDate: "2025-01-01T00:00:00Z",
  };
  const uris = [{ uri: "https://work.example.com", match: 0 }];
  for (const missing of [0, 1]) {
    const vault = { items: [login("Main"), login("Work", { fido2Credentials: [key] })] };
    vault.items[1 - missing].login.uris = uris;
    assert.match(join(vault).passkeys[0].activeReason, /original HTTPS/);
    const first = prepareAutomaticJoin(vault, findDuplicates(vault)[0], missing,
      [{ entryIndex: 1 - missing, uriIndexes: [0] }], new Set([getUrlKey(uris[0])]), { action: "keep" });
    const next = first.newVault;
    assert.equal(next.items[missing].login.uris.length, 2);
    assert.match(join(next).passkeys[0].activeReason, /original HTTPS/);
    const passkeys = new Map([["1:0", { action: "active" }]]);
    assert.throws(() => join(next, { passkeys }), /active passkey/);
    assert.equal(join(next).passkeys[0].backupReason, undefined);
  }
});

test("different reprompt settings require URL approval in both join modes and keep the source active", () => {
  const main = login("Main");
  const source = login("Work", { uris: [{ uri: "https://work.example.com", match: 0 }] });
  main.reprompt = 0;
  source.reprompt = 1;
  const vault = { items: [main, source] };
  const group = findDuplicates(vault)[0];
  const selected = [{ entryIndex: 1, uriIndexes: [0] }];
  const plan = generateJoinPlan(group, 0, selected);
  assert.ok(plan.urlsToAdd[0].warnings.includes("Different password reprompt settings"));
  for (const approved of [false, true]) {
    const verified = new Set(approved ? [getUrlKey(source.login.uris[0])] : []);
    const auto = prepareAutomaticJoin(vault, group, 0, selected, verified);
    const manual = prepareManualReview(plan, verified);
    assert.equal(auto.addedUrls.length, Number(approved));
    assert.equal(manual.urls.length, Number(approved));
    assert.equal(manual.candidates.length, 0);
    assert.ok(auto.newVault.items[1] === source);
  }
});

test("a literal passkey suffix cannot impersonate another login’s numbered key", () => {
  const key = credentialId => ({
    credentialId, keyValue: "synthetic", rpId: "example.com", keyType: "public-key",
    keyAlgorithm: "ECDSA", keyCurve: "P-256", counter: "0", discoverable: "true", creationDate: "2025-01-01T00:00:00Z",
  });
  const vault = { items: [
    login("Main"),
    login("Phone", { fido2Credentials: [key("mobile")] }),
    login("Work", { fido2Credentials: [key("first"), key("second")] }),
    login("Work · Passkey 3", { fido2Credentials: [key("third")] }),
  ] };
  const labels = join(vault).passkeys.map(option => option.label);
  assert.equal(new Set(labels).size, 4);
  assert.ok(labels.includes("Work · Item 3 · Passkey 3"));
  const result = join(vault, { passkeys: new Map([["3:0", { action: "active" }]]) });
  const active = result.passkeys.find(option => option.action === "active");
  assert.equal(active.label, "Work · Passkey 3 · Item 4");
  assert.ok(result.newVault.items[0].login.fido2Credentials[0] === vault.items[3].login.fido2Credentials[0]);
  const summary = summarizeJoin(result).sources.find(source => source.transfers.length);
  assert.equal(summary.name, active.label);
});

test("passkey numbers identify equal records without linking their choices or matching incomplete records", () => {
  const shared = { credentialId: "id", rpId: "example.com", keyValue: "synthetic" };
  const incomplete = { credentialId: "id", rpId: "example.com" };
  const vault = { items: [
    login("Main", { fido2Credentials: [shared, incomplete] }),
    login("Work", { fido2Credentials: [incomplete, { ...shared }, shared] }),
  ] };
  const result = join(vault, { passkeys: new Map([["1:2", { action: "backup", id: "saved" }]]) });
  assert.deepEqual(result.keptPasskeyNumbers, [1, 2]);
  assert.deepEqual(result.passkeys.map(key => [key.number, key.action]), [
    [3, "unchanged"], [1, "unchanged"], [1, "backup"],
  ]);
  assert.ok(result.passkeys[0].backupReason);
  assert.equal(result.archiveChoices.size, 0);
});

test("reordered passkey properties share numbers and backups while array and metadata changes stay distinct", () => {
  const key = { rpId: "example.com", keyValue: "synthetic", credentialId: "id", extra: { x: 1, y: [1, 2] } };
  const reordered = { extra: { y: [1, 2], x: 1 }, credentialId: "id", keyValue: "synthetic", rpId: "example.com" };
  const vault = { items: [key, reordered, key].map((k, i) => login("Login " + i, { fido2Credentials: [k] })) };
  assert.ok(!comparisonRows(findDuplicates(vault)[0], true).some(row => row.name === "Passkeys"));
  const passkeys = new Map(["1:0", "2:0"].map(id => [id, { action: "backup", id }]));
  const first = join(vault, { passkeys });
  assert.deepEqual(first.passkeys.map(k => k.number), [1, 1]);
  assert.equal(first.passkeys[1].reusedBackup, "shared");
  const saved = first.newVault.items[0].fields;
  assert.ok(saved.length === 1 && saved[0].value === JSON.stringify(reordered));
  const preview = join(first.newVault);
  assert.ok(preview.passkeys.every(k => k.action === "unchanged" && k.reusedBackup === "existing"));
  assert.ok(summarizeJoin(preview).sources.every(s => !s.reused && !s.transfers.length));
  assert.equal(preview.newVault, first.newVault);
  const second = join(first.newVault, { passkeys });
  assert.ok(second.passkeys.every(k => k.reusedBackup === "existing"));
  const ambiguous = JSON.stringify(key).replace("{", '{"credentialId":"another",');
  vault.items[0].fields = ["{invalid", ambiguous].map(value => ({ type: 1, value }));
  assert.ok(join(vault, { passkeys }).passkeys[0].fieldName);
  vault.items[1].login.fido2Credentials[0] = { ...key, extra: { x: 1, y: [2, 1] } };
  vault.items[2].login.fido2Credentials[0] = { ...key, counter: "1" };
  assert.deepEqual(join(vault).passkeys.map(k => k.number), [2, 3]);
});

test("selecting a later passkey first offers reuse to earlier sources and keeps the original backup", () => {
  const key = { rpId: "example.com", keyValue: "synthetic", credentialId: "id" };
  const vault = { items: [
    login("Main"), login("Phone", { fido2Credentials: [key] }), login("Laptop", { fido2Credentials: [key] }),
  ] };
  const passkeys = new Map([["2:0", { action: "backup", id: "laptop" }]]);
  const preview = join(vault, { passkeys });
  assert.equal(preview.passkeys[0].reusedBackup, "shared");
  assert.deepEqual(summarizeJoin(preview).sources[0].reused, undefined);
  passkeys.set("1:0", { action: "backup", id: "phone" });
  const shared = join(vault, { passkeys, archiveApprovals: new Set([1]) });
  assert.equal(shared.passkeys[0].reusedBackup, "shared");
  assert.equal(shared.passkeys[1].fieldName, "Passkey backup · laptop");
  assert.equal(shared.newVault.items[0].fields.length, 1);
  assert.deepEqual(shared.archived.map(source => source.entry.index), [1]);
  passkeys.delete("2:0");
  assert.equal(join(vault, { passkeys }).passkeys[0].fieldName, "Passkey backup · phone");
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

test("pending TOTP backups can be shared in either order with independent field and archive approval", () => {
  for (const [owner, other] of [[1, 2], [2, 1]]) {
    const vault = { items: [
      login("Main", { totp: "active" }), login("Phone", { totp: "shared" }), login("Laptop", { totp: "shared" }),
    ] };
    vault.items[other].fields = [{ name: "Test field", type: 0, value: "synthetic" }];
    const backupSources = new Map([[owner, "original"]]);
    const pending = join(vault, { backupSources });
    const option = pending.totpBackups[other - 1];
    assert.ok(option.shared && !option.selected && !option.fieldName);
    assert.ok(pending.customFields.get(option.source).blocked);
    assert.equal(pending.newVault.items[0].fields.length, 1);
    assert.throws(() => join(vault, { backupSources, archiveApprovals: new Set([other]) }), /archive approval/i);
    backupSources.set(other, "second");
    const result = join(vault, { backupSources, archiveApprovals: new Set([other]) });
    assert.deepEqual(result.newVault.items[0].fields.map(field => field.name), ["TOTP backup · original", "Test field"]);
    assert.deepEqual(result.archived.map(source => source.entry.index), [other]);
    assert.ok(result.newVault.items[owner] === vault.items[owner]);
    assert.deepEqual(summarizeJoin(result).sources[other - 1].reused, ["TOTP shares new backup"]);
    assert.equal(join(vault, { backupSources, action: "remove" }).removed.length, 0);
    backupSources.delete(owner);
    assert.equal(join(vault, { backupSources }).totpBackups[other - 1].fieldName, "TOTP backup · second");
  }
});
