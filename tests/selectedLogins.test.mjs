import assert from "node:assert/strict";
import test from "node:test";
import { prepareAutomaticJoin } from "../src/lib/vault/applyJoin.ts";
import { comparisonRows, countLogins } from "../src/lib/vault/compareLogins.ts";
import { findDuplicates, selectedLoginGroup } from "../src/lib/vault/findDuplicates.ts";
import { generateJoinPlan, getUrlKey } from "../src/lib/vault/joinDuplicates.ts";
import { indexOriginalItems, workingCopy } from "../src/lib/vault/vaultState.ts";

const login = (domain, username = "demo") => ({
  id: crypto.randomUUID(), name: "Sample", type: 1, revisionDate: "2026-01-01T00:00:00Z",
  login: { username, password: "synthetic", uris: [{ uri: "https://" + domain, match: 0 }] },
});
const selected = [{ entryIndex: 1, uriIndexes: [0] }];

test("edited comparisons show differing usernames and omit shared or empty usernames", () => {
  const vault = { items: ["demo", "Demo", " ", null, "demo"].map(name => login("example.com", name)) };
  const usernames = (indexes, differences) => comparisonRows(selectedLoginGroup(vault, indexes), differences)
    .find(row => row.name === "Username");
  assert.deepEqual(usernames([0, 1, 2, 3], true).cells.flat().map(cell => cell.label), ["demo", "Demo", "—", "—"]);
  assert.equal(usernames([0, 4], false), undefined);
  assert.equal(usernames([2, 3], false), undefined);
});

test("search totals count each login once across overlapping detected and edited groups", () => {
  const vault = { items: [login("example.com"), login("example.com"), login("demo.net")] };
  vault.items[1].login.totp = "synthetic";
  const detected = findDuplicates(vault);
  const edited = selectedLoginGroup(vault, [1, 2]);
  assert.deepEqual(countLogins([edited, ...detected]), { related: 3, protectedCount: 1 });
});

test("selected logins bypass detection but a new site still requires approval", () => {
  const vault = { items: [login("example.com"), login("demo.net")] };
  assert.equal(findDuplicates(vault).length, 0);
  const group = selectedLoginGroup(vault, [0, 1]);
  assert.equal(group.selected, true);
  assert.equal(group.username, "demo");
  assert.equal(group.matches.length, 0);
  assert.ok(prepareAutomaticJoin(vault, group, { mainIndex: 0, selections: selected }).newVault === vault);
  const plan = generateJoinPlan(group, 0, selected);
  const approved = new Set(plan.urlsToAdd.map(getUrlKey));
  const result = prepareAutomaticJoin(vault, group, { mainIndex: 0, selections: selected, verifiedUrls: approved });
  assert.equal(result.newVault.items[0].login.uris.length, 2);
  assert.ok(result.newVault.items[1].archivedDate);
  assert.ok(!vault.items[1].archivedDate);
  assert.throws(() => prepareAutomaticJoin(result.newVault, group, {
    mainIndex: 0, selections: selected,
  }), /changed/);
});

test("different or missing usernames keep key and removal restrictions after URL approval", () => {
  for (const username of ["other", null, " "]) {
    const source = login("app.example.com", username);
    source.login.totp = "synthetic";
    source.login.fido2Credentials = [{ rpId: "example.com", keyValue: "test", credentialId: "test" }];
    const vault = { items: [login("example.com"), source] };
    const group = selectedLoginGroup(vault, [0, 1]);
    assert.equal(group.username, "");
    assert.equal(group.protectedCount, 1);
    assert.ok(prepareAutomaticJoin(vault, group, { mainIndex: 0, selections: selected }).newVault === vault);
    const verified = new Set([getUrlKey(source.login.uris[0])]);
    const result = prepareAutomaticJoin(vault, group, {
      mainIndex: 0, selections: selected, verifiedUrls: verified, action: "remove",
    });
    const warning = username?.trim() ? "Different username" : "Username comparison unavailable";
    assert.ok(result.plan.sources[0].warnings.includes(warning));
    assert.equal(result.plan.sources[0].totp, "restricted");
    assert.equal(result.plan.sources[0].passkeys, "restricted");
    assert.ok(result.newVault.items[1] === source);
  }
});

test("missing or blank usernames cannot authorize archiving a login without URLs", () => {
  for (const username of [null, "", " "]) {
    const source = login("example.com", username);
    delete source.login.uris;
    const vault = { items: [login("example.com", username), source] };
    const group = selectedLoginGroup(vault, [0, 1]);
    assert.equal(group.username, "");
    const result = prepareAutomaticJoin(vault, group, {
      mainIndex: 0, selections: [{ entryIndex: 1, uriIndexes: [] }],
    });
    assert.equal(result.plan.sources[0].credentialsMatch, false);
    assert.ok(result.newVault === vault);
  }
});

test("selection binds current indexes to original labels, even for blank usernames or missing websites", () => {
  const original = { items: [login("demo.net"), login("demo.net", " "), login("example.com", null)] };
  original.items[2].id = original.items[0].id.toUpperCase();
  delete original.items[1].login.uris;
  const items = [...original.items];
  items[2] = { ...items[2], notes: "Local change" };
  const current = workingCopy(original, items, new Set([0]));
  const originals = indexOriginalItems(original);
  assert.equal(originals.byId.get(original.items[0].id), null);
  assert.equal(originals.byId.get(original.items[1].id), original.items[1]);
  const group = selectedLoginGroup(current, [1, 0], originals);
  assert.equal(group.username, "");
  assert.deepEqual(group.entries.map(e => [e.index, e.displayName]), [
    [1, "Sample · Item 3"], [0, "Sample · Item 2"],
  ]);
  assert.ok(group.entries[0].original === original.items[2]);
  assert.ok(group.entries[0].item === current.items[1]);
});

test("selection rejects invalid indexes, repeated entries and unavailable records", () => {
  const active = login("example.com");
  const vault = { items: [
    active, { ...active, archivedDate: active.revisionDate }, { ...active, deletedDate: active.revisionDate },
    { ...active, type: 2 }, { ...active, login: null }, { name: "Empty", type: 1 },
  ] };
  for (const indexes of [[], [0], [0, 0]]) assert.throws(() => selectedLoginGroup(vault, indexes), /distinct/);
  for (const index of [-1, 0.5, "0", 1, 2, 3, 4, 5, 6]) {
    assert.throws(() => selectedLoginGroup(vault, [0, index]), /active logins/);
  }
});
