import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runCryptoInWorker } from "../electron/cryptoWorker.ts";
import {
  DEMO_PASSWORD, isDecryptedVault, readEncryptedBitwardenExport,
} from "../src/lib/openInBitwarden.ts";
import { findDuplicates, scanInput, scanDuplicates, duplicateGroups } from "../src/lib/vault/findDuplicates.ts";
import { comparisonRows, countLogins } from "../src/lib/vault/compareLogins.ts";
import { itemDetails } from "../src/lib/vault/itemDetails.ts";
import { matchesSearch } from "../src/lib/vault/searchVault.ts";
import {
  generateJoinPlan, getUrlKey, prepareManualReview, getRecentItems, getRevision, requiresReview,
} from "../src/lib/vault/joinDuplicates.ts";
import { getFieldKey, prepareAutomaticJoin } from "../src/lib/vault/applyJoin.ts";
import { summarizeJoin } from "../src/lib/vault/joinSummary.ts";
import { compactLoginName, countVaultItems, describeItemChange, hasUnexportedVaultChanges, indexOriginalItems, isArchivedItem, recordVaultExport } from "../src/lib/vault/vaultState.ts";
import { importLimitWarnings } from "../src/lib/vault/importLimits.ts";

// Decrypt each bundled sample once and give every test a fresh copy.
async function openDemo(filename) {
  const file = new File([readFileSync(new URL("../src/lib/vault/" + filename, import.meta.url))], filename);
  const json = JSON.stringify(await readEncryptedBitwardenExport(file));
  const opened = await runCryptoInWorker({ mode: "decrypt", json, password: DEMO_PASSWORD });
  assert.ok(opened.ok, "The prefilled password must unlock " + filename);
  return { json, createVault: () => JSON.parse(opened.value) };
}
const { json: demoJson, createVault: createDemoVault } = await openDemo("demo.json");
const { createVault: createPasskeyVault } = await openDemo("demo-passkeys.json");

function backupPasskeys(...ids) {
  return new Map(ids.map((id, i) => [id, { action: "backup", id: "01234567-abc" + i }]));
}

// Test URL safeguards independently of the demo's TOTP and passkey protections.
function createUrlTestVault() {
  const vault = createDemoVault();
  for (const item of vault.items) {
    delete item.login?.totp;
    delete item.login?.fido2Credentials;
  }
  return vault;
}

// Check both the proposed actions and the resulting working copy.
function checkArchiveAndRemoval(vault, group, selection, eligible, verified = new Set()) {
  const archive = prepareAutomaticJoin(vault, group, 0, selection, verified, { action: "archive" });
  const remove = prepareAutomaticJoin(vault, group, 0, selection, verified, { action: "remove" });
  assert.deepEqual(archive.archived.map(source => source.entry.index), eligible);
  assert.deepEqual(remove.removed.map(source => source.entry.index), eligible);
  assert.equal(archive.removed.length + remove.archived.length, 0);
  assert.equal(archive.newVault.items.length, vault.items.length);
  assert.equal(remove.newVault.items.length, vault.items.length - eligible.length);
  for (const { entryIndex } of selection) {
    const source = vault.items[entryIndex];
    if (eligible.includes(entryIndex)) assert.ok(archive.newVault.items[entryIndex].archivedDate);
    else assert.equal(archive.newVault.items[entryIndex], source);
    assert.equal(remove.newVault.items.includes(source), !eligible.includes(entryIndex));
  }
  return archive;
}

test("the demo requires its password and opens with the expected sample items", async () => {
  const wrong = await runCryptoInWorker({ mode: "decrypt", json: demoJson, password: "wrong" });
  assert.equal(wrong.ok, false);
  const vault = createDemoVault();
  assert.equal(vault.items.length, 5);
  assert.equal(vault.items[4].type, 2);
  assert.equal(findDuplicates(vault, "strict").length, 0);
  assert.deepEqual(findDuplicates(vault).map(group => group.entries.length), [3]);
  assert.deepEqual(findDuplicates(vault, "broad").map(group => group.entries.length), [4]);
});

test("the passkey demo backs up four passkeys and one TOTP and archives only approved logins", async () => {
  const vault = createPasskeyVault();
  const original = JSON.stringify(vault);
  const groups = findDuplicates(vault);
  assert.equal(groups.length, 1);
  const [main, work, phone, tablet] = vault.items;
  const keys = vault.items.map(item => item.login.fido2Credentials);
  assert.deepEqual(keys.map(list => list.length), [1, 2, 1, 1]);
  assert.equal(new Set(keys.flat().map(key => key.credentialId)).size, 5);
  const selection = [1, 2, 3].map(entryIndex => ({ entryIndex, uriIndexes: [0] }));
  const verified = new Set([work, phone, tablet].map(item => getUrlKey(item.login.uris[0])));
  const result = prepareAutomaticJoin(vault, groups[0], 0, selection, verified, {
    passkeys: backupPasskeys("1:0", "1:1", "2:0", "3:0"),
    backupSources: new Map([[2, "totp"]]), archiveApprovals: new Set([1, 2]),
  });
  const [kept, laptop, mobile, travel] = result.newVault.items;
  assert.ok(kept.login.totp && kept.login.totp === main.login.totp && kept.login.fido2Credentials === keys[0]);
  assert.equal(kept.login.uris.length, 4);
  assert.equal(kept.fields.length, 7);
  assert.deepEqual(kept.fields.slice(5), tablet.fields);
  const values = keys.slice(1).flat().map(key => JSON.stringify(key)).concat(phone.login.totp);
  assert.ok(values.every(value => kept.fields.some(field => field.type === 1 && field.value === value)));
  assert.deepEqual([...result.archiveChoices.keys()].map(source => source.entry.index), [1, 2, 3]);
  assert.deepEqual(result.archiveChoices.get(result.plan.sources[2]), { notes: true });
  assert.deepEqual(summarizeJoin(result), {
    main: "Main account", urlCount: 3, archived: 2, removed: 0,
    sources: [
      { name: "Work laptop", outcome: "archived", transfers: [
        { kind: "url", label: "URL" }, { kind: "passkey", label: "Passkeys 2, 3 backed up" },
      ] },
      { name: "Personal phone", outcome: "archived", transfers: [
        { kind: "url", label: "URL" }, { kind: "totp", label: "TOTP backup" }, { kind: "passkey", label: "Passkey 4 backup" },
      ] },
      { name: "Travel tablet", outcome: "active", fieldActions: ["new", "new"], transfers: [
        { kind: "url", label: "URL" }, { kind: "passkey", label: "Passkey 5 backup" }, { kind: "fields", label: "2 custom fields" },
      ] },
    ],
  });
  assert.ok(laptop.archivedDate && laptop.login === work.login && mobile.archivedDate && mobile.login === phone.login);
  assert.ok(!kept.archivedDate && travel === tablet && !travel.archivedDate);
  assert.ok(result.retained[0].reasons.includes("Notes and custom fields differ"));
  assert.ok(kept.notes === main.notes && travel.notes !== kept.notes);
  assert.ok(JSON.stringify(vault) === original);

  const joined = JSON.stringify(result.newVault);
  const exported = await runCryptoInWorker({ mode: "encrypt", json: joined, password: DEMO_PASSWORD });
  assert.ok(exported.ok);
  const reopened = await runCryptoInWorker({ mode: "decrypt", json: exported.value, password: DEMO_PASSWORD });
  assert.ok(reopened.ok && reopened.value === joined, "All native keys, hidden fields and archive dates must survive export");
});

test("exports and reopens a vault larger than 32 MiB", async () => {
  const items = Array(8192).fill({ type: 2, name: "Synthetic note", notes: "x".repeat(4096) });
  const json = JSON.stringify({ encrypted: false, folders: [], items });
  const password = "Synthetic large export";
  const saved = await runCryptoInWorker({ mode: "encrypt", json, password });
  assert.ok(saved.ok);
  const file = new Blob([saved.value]);
  assert.ok(file.size > 32 * 1024 * 1024);
  const envelope = await readEncryptedBitwardenExport(file);
  const opened = await runCryptoInWorker({ mode: "decrypt", json: JSON.stringify(envelope), password });
  assert.ok(opened.ok && opened.value === json);
});

test("validates the encrypted envelope", async () => {
  await assert.rejects(readEncryptedBitwardenExport(new Blob(["{"])), /Unable to read/);
  await assert.rejects(
    readEncryptedBitwardenExport(new Blob(['{"encrypted":true,"items":[]}'])),
    /password-protected/
  );

  const envelope = {
    encrypted: true,
    passwordProtected: true,
    salt: "c3ludGhldGlj",
    kdfType: 0,
    kdfIterations: 600000,
    encKeyValidation_DO_NOT_EDIT: "2.synthetic",
    data: "2.synthetic",
    unknownField: { keep: true },
  };
  assert.deepEqual(await readEncryptedBitwardenExport(new Blob([JSON.stringify(envelope)])), envelope);
});

test("validates nested fields while accepting unknown fields and future match values", () => {
  const vault = createDemoVault();
  assert.equal(isDecryptedVault(vault), true);

  const first = vault.items[0];
  first.login.uris.push({ uri: "https://example.com/future", match: 99, extraProperty: [1] });
  first.login.futureField = { preserve: ["extension"] };
  first.folderId = null;
  const snapshot = structuredClone(vault);

  assert.equal(isDecryptedVault(vault), true);
  assert.deepEqual(vault, snapshot);
  assert.equal(isDecryptedVault({ ...vault, folders: "invalid" }), false);

  first.login.username = { invalid: true };
  assert.equal(isDecryptedVault(vault), false);
  first.login.username = null;
  first.login.uris.push({ uri: ["invalid"], match: 0 });
  assert.equal(isDecryptedVault(vault), false);
});

test("counts each protected login once and reports the actual reviewed vault size", () => {
  const vault = createDemoVault();
  vault.items[0].login.fido2Credentials = [{ credentialId: "first" }, { credentialId: "second" }];
  const groups = findDuplicates(vault, "broad");
  assert.deepEqual(countLogins(groups), { related: 4, protectedCount: 3 });
  assert.deepEqual(countLogins([]), { related: 0, protectedCount: 0 });
});

test("same-name logins keep their item numbers even when one is ignored", () => {
  const vault = createDemoVault();
  vault.items[1].name = vault.items[3].name = "Work";
  const [group] = findDuplicates(vault);
  const plan = generateJoinPlan(group, 0, [{ entryIndex: 1, uriIndexes: [0] }]);
  assert.equal(plan.main.displayName, plan.main.item.name);
  assert.equal(plan.sources[0].entry.displayName, "Work · Item 2");
  assert.equal(plan.ignored.find(entry => entry.index === 3).displayName, "Work · Item 4");
  assert.equal(vault.items[1].name, "Work");
});

test("blank names and literal item numbers cannot hide another login in the diagram", () => {
  const names = ["", "   ", "Item 1", "Account", "Account", "Account · Item 4"];
  const items = names.map(name => ({ name, type: 1, login: { username: "sample", uris: [{ uri: "https://example.com" }] } }));
  const [group] = findDuplicates({ items });
  const labels = group.entries.map(entry => compactLoginName(entry.displayName));
  assert.deepEqual(labels.slice(0, 2), ["Item 1", "Item 2"]);
  assert.equal(new Set(labels).size, items.length);
  assert.deepEqual(items.map(item => item.name), names);
  assert.ok(!matchesSearch(items[2], "Item 1", labels[2]));
  assert.ok(!matchesSearch(items[4], "Account · Item 2", "Account · Item 20"));
});

test("Unicode labels remain distinct after abbreviation without changing the original names", () => {
  const names = ["Café", "Cafe\u0301", "1234567890123hiddenAΣ123456789", "1234567890123hidden1Σ123456789"];
  const items = names.map(name => ({ type: 1, name }));
  const { displayNames } = indexOriginalItems({ items });
  for (const [i, displayName] of displayNames.entries()) {
    assert.ok(compactLoginName(displayName).endsWith(" · Item " + (i + 1)));
    assert.equal(items[i].name, names[i]);
  }
});

test("pasting a numbered label cannot select another item with different capitalization", () => {
  for (const name of ["Work", "A very long company account"]) {
    const items = [name, name, name.toLowerCase() + " · item 2"].map(name => ({ type: 1, name }));
    const { displayNames } = indexOriginalItems({ items });
    assert.equal(displayNames[1], name + " · Item 2");
    const found = items.filter((item, i) => matchesSearch(item, displayNames[1], displayNames[i]));
    assert.deepEqual(found, [items[1]]);
    assert.equal(new Set(displayNames.map(label => compactLoginName(label).toLowerCase())).size, 3);
  }
});

test("numbered labels stay searchable across removals, earlier snapshots and manual review", () => {
  for (const ids of [[null, null, null, null], ["Case", "case", "CASE", "case"]]) {
    const vault = createUrlTestVault();
    const [main, source] = vault.items;
    vault.items = ids.map((id, i) => ({ ...source, id, name: i === 2 ? "Work  login" : "Work login" }));
    vault.items[1] = { ...main, id: ids[1], name: "Work login" };
    const before = JSON.stringify(vault);
    const remove = (v, keep, drop) => prepareAutomaticJoin(v, findDuplicates(v)[0], keep,
      [{ entryIndex: drop, uriIndexes: [0] }], new Set(), { action: "remove" });
    const first = remove(vault, 1, 0);
    const second = remove(first.newVault, 0, 1);
    const [group] = findDuplicates(second.newVault);
    assert.deepEqual(group.entries.map(e => e.displayName), ["Work login · Item 2", "Work login · Item 4"]);
    assert.equal(summarizeJoin(second).sources[0].name, "Work login · Item 3");
    const survivor = group.entries[1];
    assert.ok(matchesSearch(survivor.item, survivor.displayName, survivor.displayName));
    assert.ok(!matchesSearch(survivor.item, "Work login · Item 3", survivor.displayName));
    const manual = prepareManualReview(generateJoinPlan(group, 0, [{ entryIndex: 1, uriIndexes: [0] }]), new Set());
    assert.equal(manual.urls.length, 1);
    assert.equal(manual.candidates.length, 0);
    assert.match(manual.retained[0].reasons.join(" "), /item ID/);
    const reverse = generateJoinPlan(group, 1, [{ entryIndex: 0, uriIndexes: [0, 1] }]);
    assert.equal(reverse.urlsToAdd.length, 0);
    assert.equal(findDuplicates(first.newVault)[0].entries[1].displayName, "Work login · Item 3");
    assert.ok(before === JSON.stringify(vault));
  }
});

test("Bitwarden count limits warn only above the limits and leave every record intact", () => {
  const vault = {
    items: Array.from({ length: 40_000 }, (_, i) => ({
      folderId: i < 7_000 ? "a" : null, collectionIds: ["b", "c"],
    })),
    folders: Array(2_000).fill({}), collections: Array(2_000).fill({}),
  };
  assert.deepEqual(importLimitWarnings(vault), []);
  vault.items.push({ folderId: "a", collectionIds: ["b"] });
  vault.folders.push({});
  vault.collections.push({});
  assert.deepEqual(importLimitWarnings(vault), [
    "40,001 items (limit 40,000)", "2,001 folders (limit 2,000)", "2,001 shared folders (limit 2,000)",
    "7,001 item-folder relationships (limit 7,000)", "80,001 item-shared folder relationships (limit 80,000)",
  ]);
  assert.equal(vault.items.length, 40_001);
});

test("whitespace-only TOTP is visibly protected and cannot be moved or overwritten", () => {
  const vault = createUrlTestVault();
  const [main, source] = vault.items;
  vault.items = [main, source];
  source.login.uris = structuredClone(main.login.uris);
  source.login.totp = "  \t";
  main.login.totp = null;
  const [group] = findDuplicates(vault);
  assert.equal(countLogins([group]).protectedCount, 1);
  const row = comparisonRows(group, true).find(row => row.name === "TOTP");
  assert.deepEqual(row.cells.flat(), [{ label: "—" }, { label: "Invalid" }]);

  const selected = [{ entryIndex: 1, uriIndexes: [0] }];
  const plan = generateJoinPlan(group, 0, selected);
  assert.equal(prepareManualReview(plan, new Set()).candidates.length, 0);
  assert.equal(checkArchiveAndRemoval(vault, group, selected, []).newVault, vault);
  const move = () => prepareAutomaticJoin(vault, findDuplicates(vault)[0], 0, selected,
    new Set(), { action: "remove", totp: { sourceIndex: 1, approvedAction: "remove" } });
  assert.throws(move, /TOTP/);
  main.login.totp = source.login.totp;
  source.login.totp = "synthetic-key";
  assert.throws(move, /TOTP/);
});

test("joining both demo TOTP logins copies at most one key and protects the other login", () => {
  const vault = createDemoVault();
  const original = structuredClone(vault);
  const [group] = findDuplicates(vault);
  const first = vault.items[1];
  const second = vault.items[3];
  assert.ok(first.login.totp && second.login.totp && first.login.totp !== second.login.totp);
  const row = comparisonRows(group, true).find(row => row.name === "TOTP");
  assert.deepEqual(row.cells.flat().filter(cell => cell.label !== "—"), [
    { label: "Key 1" }, { label: "Key 2" },
  ]);
  const selection = [1, 3].map(entryIndex => ({ entryIndex, uriIndexes: [0] }));
  const plan = generateJoinPlan(group, 0, selection);
  const approved = new Set(plan.urlsToAdd.map(getUrlKey));
  assert.equal(prepareManualReview(plan, approved).candidates.length, 0);
  const join = (totp, action) => prepareAutomaticJoin(vault, group, 0, selection, approved, { action, totp });
  const unchanged = join();
  assert.equal(unchanged.addedUrls.length, 2);
  assert.equal(unchanged.newVault.items[0].login.totp, undefined);
  assert.deepEqual(unchanged.removed, []);

  for (const sourceIndex of [1, 3]) {
    const copy = join({ sourceIndex });
    assert.equal(copy.newVault.items[0].login.totp, vault.items[sourceIndex].login.totp);
    assert.deepEqual(copy.removed, []);
    assert.equal(copy.newVault.items[1], first);
    assert.equal(copy.newVault.items[3], second);
  }

  const archive = join({ sourceIndex: 1, approvedAction: "archive" });
  assert.deepEqual(archive.archived.map(source => source.entry.index), [1]);
  assert.ok(archive.newVault.items[1].login.totp === archive.newVault.items[0].login.totp);
  assert.equal(archive.newVault.items[3], second);
  for (const action of ["archive", "remove"]) {
    const other = action === "archive" ? "remove" : "archive";
    assert.equal(join({ sourceIndex: 1, approvedAction: other }, action).newVault.items[1], first);
  }
  const move = join({ sourceIndex: 1, approvedAction: "remove" }, "remove");
  assert.deepEqual(move.removed.map(source => source.entry.index), [1]);
  assert.equal(move.newVault.items[0].login.totp, first.login.totp);
  assert.ok(move.newVault.items.includes(second));
  assert.deepEqual(join({ sourceIndex: 3, approvedAction: "remove" }, "remove").removed, []);
  assert.deepEqual(vault, original);
});

test("extra TOTP keys require individual approval and preserve the active key, fields and sources", () => {
  const vault = createDemoVault();
  const [main, first, , second] = vault.items;
  main.fields = [{ name: "Existing", value: "synthetic", type: 0 }];
  const selection = [1, 3].map(entryIndex => ({ entryIndex, uriIndexes: [] }));
  const join = (items, ids, choice) => prepareAutomaticJoin(items, findDuplicates(items)[0], 0,
    selection, new Set(), { totp: choice, backupSources: new Map(ids.map(id => [id, "01234567-abc" + id])) });

  assert.throws(() => join(vault, [1]), /TOTP backup/);
  const copy = join(vault, [3], { sourceIndex: 1 });
  assert.ok(copy.newVault.items[0].login.totp === first.login.totp);
  assert.ok(copy.newVault.items[0].fields[1].value === second.login.totp);
  assert.equal(copy.totpBackups.length, 1);

  main.login.totp = "existing-key";
  assert.equal(join(vault, []).newVault, vault);
  const both = join(vault, [1, 3]);
  const kept = both.newVault.items[0];
  assert.equal(kept.login.totp, "existing-key");
  assert.equal(kept.fields[0], main.fields[0]);
  assert.equal(main.fields.length, 1);
  assert.equal(kept.fields.length, 3);
  assert.ok(kept.fields.slice(1).every(field => field.type === 1 && field.linkedId === null));
  assert.notEqual(kept.fields[1].name, kept.fields[2].name);
  assert.ok(kept.fields[1].value === first.login.totp && kept.fields[2].value === second.login.totp);
  assert.equal(both.removed.length, 0);
  const saved = join(both.newVault, []).totpBackups;
  assert.equal(saved.length, 2);
  assert.ok(saved.every(option => option.existing && !option.selected && !option.fieldName));
  second.login.totp = first.login.totp;
  assert.equal(join(vault, []).totpBackups.length, 2);
  first.organizationId = "other";
  second.collectionIds = ["private"];
  assert.equal(join(vault, []).totpBackups.length, 0);
  assert.throws(() => join(vault, [1]), /TOTP backup/);
  first.organizationId = null;
  first.login.totp = " ";
  assert.throws(() => join(vault, [1]), /TOTP backup/);
  first.login.totp = "x".repeat(5000);
  assert.throws(() => join(vault, [1]), /TOTP backup/);
});

test("filters on actual login values while keeping secrets out of visible comparison labels", () => {
  const vault = createDemoVault();
  const [initial] = findDuplicates(vault, "broad");
  const differences = comparisonRows(initial, true);
  assert.deepEqual(differences.map(row => row.name), ["Websites", "TOTP", "Passkeys", "Additional data", "Last modified"]);
  assert.deepEqual(differences.find(row => row.name === "Passkeys").cells[3], [{ label: "1" }]);
  const [main, other] = vault.items;
  vault.items = [main, other];
  other.login.uris = [{ ...main.login.uris[0], match: 3 }];
  other.login.password = "distinct-synthetic-password";
  main.login.fido2Credentials = [{ credentialId: "first" }];
  other.login.fido2Credentials = [{ credentialId: "second" }];
  other.passwordHistory = [{ password: "earlier" }, { password: "oldest" }];
  const [group] = findDuplicates(vault);
  const rows = comparisonRows(group, true);
  const labels = rows.flatMap(row => row.cells.flat().map(cell => cell.label));
  assert.ok(!labels.some(label => /password|first|second|earlier|oldest/.test(label)));
  assert.ok(rows.some(row => row.name === "Websites"));
  assert.ok(rows.some(row => row.name === "Password"));
  assert.ok(rows.some(row => row.name === "Passkeys"));
  assert.equal(rows.find(row => row.name === "Password history").cells[1].length, 2);
  assert.ok(!rows.some(row => row.name === "Notes"));
});

test("item details mask credentials and give every key and backup its own reveal control", () => {
  const rows = itemDetails({
    type: 1, name: "Login", notes: "private-note", metadata: "private-data",
    login: {
      uris: [{ uri: "https://example.com/private-path", match: 3 }], password: "private-password",
      totp: "private-totp", fido2Credentials: [{ keyValue: "private-first" }, { keyValue: "private-second" }],
      extra: "private-extra",
    },
    fields: [
      { name: "Passkey backup · 01234567-abcd", type: 1, value: "private-a" },
      { name: "Passkey backup · 01234567-abce", type: 1, value: "private-b" },
      { name: "private-name", value: "private-field", type: 1 },
    ],
    passwordHistory: [{ password: "private-previous" }],
  });
  const values = rows.flatMap(row => row.values);
  assert.ok(values.some(v => v.label === "example.com · Exact"));
  assert.equal(values.filter(v => v.label.includes("Passkey backup")).length, 2);
  assert.ok(values.every(v => v.id && !v.label.includes("private-")));
  assert.equal(new Set(values.map(v => v.id)).size, values.length);
  const details = JSON.stringify(values.map(v => v.detail));
  for (const value of ["private-totp", "private-first", "private-second", "private-a", "private-b", "private-data", "private-extra"]) {
    assert.ok(details.includes(value));
  }

  for (const item of [
    { type: 2, notes: "private" },
    { type: 3, card: { number: "private", code: { nested: "excluded" } } },
    { type: 4, identity: { email: "private", other: "excluded" } },
    { type: 5, sshKey: { privateKey: "private" } },
  ]) {
    const cells = itemDetails(item).flatMap(row => row.values);
    assert.equal(cells.length, 1);
    assert.ok(cells[0].id && cells[0].detail === "private" && cells[0].label === "••••••••");
  }
});

test("manual review excludes unverified URLs and protects their sources until every URL is verified", () => {
  const [group] = findDuplicates(createDemoVault(), "broad");
  const plan = generateJoinPlan(group, 0, [{ entryIndex: 2, uriIndexes: [0, 1] }]);
  const [first, second] = plan.urlsToAdd.map(getUrlKey);
  const pending = prepareManualReview(plan, new Set([first]));
  assert.equal(pending.urls.length, 1);
  assert.equal(pending.skipped.length, 1);
  assert.equal(pending.candidates.length, 0);
  assert.equal(pending.retained.length, 1);
  const verified = prepareManualReview(plan, new Set([first, second]));
  assert.equal(verified.candidates.length, 1);
  assert.equal(verified.urls.length, 2);
});

test("excluding a shared same-site URL keeps every contributor active in both modes", () => {
  const vault = createUrlTestVault();
  vault.items[2].login.uris = structuredClone(vault.items[1].login.uris);
  const [group] = findDuplicates(vault);
  const selected = [1, 2].map(entryIndex => ({ entryIndex, uriIndexes: [0] }));
  const plan = generateJoinPlan(group, 0, selected);
  const excludedUrls = new Set(plan.urlsToAdd.map(getUrlKey));
  const verified = new Set();
  assert.equal(prepareManualReview(plan, verified).candidates.length, 2);
  const manual = prepareManualReview(plan, verified, excludedUrls);
  assert.equal(manual.urls.length, 0);
  assert.equal(manual.retained.length, 2);
  for (const action of ["archive", "remove"]) {
    const result = prepareAutomaticJoin(vault, group, 0, selected, verified, { action, excludedUrls });
    assert.equal(result.newVault, vault);
    assert.equal(result.retained.length, 2);
    assert.equal(result.omittedUrls[0].reason, "Excluded from this join");
    assert.ok(summarizeJoin(result).sources.every(s => s.outcome === "active" && !s.transfers.length));
  }
});

test("manual instructions use the imported main login even after a partial local join and index shift", () => {
  const vault = createUrlTestVault();
  const [main, source, other] = vault.items;
  vault.items = [other, main, source];
  other.login.uris = structuredClone(main.login.uris);
  source.login.uris.push({ uri: "https://mail.example.com", match: 0 });
  const local = prepareAutomaticJoin(vault, findDuplicates(vault)[0], 1, [
    { entryIndex: 0, uriIndexes: [0] }, { entryIndex: 2, uriIndexes: [0] },
  ], new Set(), { action: "remove" }).newVault;
  assert.equal(local.items.length, 2);
  const [group] = duplicateGroups(local, scanDuplicates(scanInput(local)), indexOriginalItems(vault));
  const selected = [{ entryIndex: 1, uriIndexes: [0, 1] }];
  const manual = prepareManualReview(generateJoinPlan(group, 0, selected), new Set());
  assert.equal(manual.urls.length, 2);
  assert.equal(manual.candidates.length, 1);
  assert.equal(prepareAutomaticJoin(local, group, 0, selected).addedUrls.length, 1);
  const reversed = generateJoinPlan(group, 1, [{ entryIndex: 0, uriIndexes: [0, 1] }]);
  const blocked = prepareManualReview(reversed, new Set());
  assert.equal(blocked.candidates.length, 0);
  assert.equal(blocked.urls.length, 0);
  assert.match(blocked.retained[0].reasons.join(" "), /local changes/);
  assert.equal(main.login.uris.length, 1);
});

test("removal details distinguish excluded metadata from matching fields and protected differences", () => {
  const vault = createUrlTestVault();
  const [main, source] = vault.items;
  main.fields = [{ name: "private label", value: "private value", type: 1 }];
  main.notes = "private note";
  main.login.totp = source.login.totp = "private key";
  source.fields = structuredClone(main.fields);
  source.notes = main.notes;
  source.folderId = "private folder";
  source.favorite = true;
  source.creationDate = "2020-01-01T00:00:00Z";
  const [group] = findDuplicates(vault);
  const summary = () => summarizeJoin(prepareAutomaticJoin(vault, group, 0, [{ entryIndex: 1, uriIndexes: [0] }],
    new Set([getUrlKey(source.login.uris[0])]), { action: "remove", totp: { sourceIndex: 1, approvedAction: "remove" } }));
  assert.deepEqual(summary().sources[0].removal, {
    omitted: ["login name", "folder assignment", "favorite status", "item ID", "creation date", "modification date"],
    matched: ["notes", "1 custom field", "TOTP"],
  });
  source.fields[0].value = "different";
  const protectedJoin = summary();
  assert.equal(protectedJoin.removed, 0);
  assert.equal(protectedJoin.sources[0].outcome, "active");
  assert.equal(protectedJoin.sources[0].removal, undefined);
});

test("archive preserves complete sources by default, keep leaves them active and only remove omits them", () => {
  const vault = createUrlTestVault();
  const [main, source, previous, trashed, note] = vault.items;
  previous.archivedDate = "2026-01-01T00:00:00Z";
  trashed.deletedDate = "2026-02-01T00:00:00Z";
  trashed.archivedDate = previous.archivedDate;
  assert.equal(isArchivedItem(trashed), false);
  source.favorite = true;
  const original = structuredClone(vault);
  const [group] = findDuplicates(vault);
  const join = action => prepareAutomaticJoin(vault, group, 0, [{ entryIndex: 1, uriIndexes: [0] }], new Set(), { action });
  const archived = join();
  const { items } = archived.newVault;
  const { archivedDate } = items[1];
  assert.equal(new Date(archivedDate).toISOString(), archivedDate);
  assert.deepEqual(items[1], { ...source, archivedDate });
  assert.deepEqual(items.slice(2), [previous, trashed, note]);
  assert.equal(archived.removed.length, 0);
  assert.equal(findDuplicates(archived.newVault).length, 0);
  assert.deepEqual(countVaultItems(archived.newVault), { active: 2, archived: 2, trashed: 1, total: 5 });
  assert.equal(describeItemChange(countVaultItems(vault), countVaultItems(archived.newVault)),
    "3 → 2 active · 1 newly archived · 0 removed\n5 total items · 2 archived overall · 1 in trash");
  const kept = join("keep");
  assert.equal(kept.newVault.items[1], source);
  assert.deepEqual(kept.newVault.items[0], items[0]);
  assert.equal(findDuplicates(kept.newVault).length, 1);
  const removed = join("remove");
  assert.deepEqual(removed.newVault.items, [items[0], previous, trashed, note]);
  assert.deepEqual(vault, original);
  source.login.uris = main.login.uris;
  assert.equal(join("keep").newVault, vault);
});

test("archived logins are excluded from scans and rejected on both sides of stale joins", () => {
  const selected = [{ entryIndex: 1, uriIndexes: [0] }];
  for (const index of [0, 1]) {
    const vault = createUrlTestVault();
    vault.items.length = 2;
    const [group] = findDuplicates(vault);
    vault.items[index].archivedDate = "2026-06-22T12:00:00Z";
    assert.equal(findDuplicates(vault).length, 0);
    assert.throws(() => generateJoinPlan(group, 0, selected));
    assert.throws(() => prepareAutomaticJoin(vault, group, 0, selected));
    vault.items[index].archivedDate = null;
    assert.equal(findDuplicates(vault).length, 1);
  }
});

test("HTTP authentication differences block URL transfers and removal even with verification", () => {
  const vault = createUrlTestVault();
  vault.items.length = 2;
  const [main, source] = vault.items;
  const selected = [{ entryIndex: 1, uriIndexes: [0] }];
  const verified = new Set([getUrlKey(source.login.uris[0])]);
  for (const [a, b] of [[true, false], [false, true], [true, undefined]]) {
    main.login.httpAuthenticationEnabled = a;
    source.login.httpAuthenticationEnabled = b;
    const [group] = findDuplicates(vault);
    assert.ok(comparisonRows(group, true).some(row => row.name === "HTTP authentication"));
    const manual = prepareManualReview(generateJoinPlan(group, 0, selected), verified);
    const automatic = checkArchiveAndRemoval(vault, group, selected, [], verified);
    assert.equal(automatic.plan.sources[0].credentialsMatch, false);
    assert.equal(automatic.newVault, vault);
    assert.equal(manual.urls.length + manual.candidates.length, 0);
    for (const skipped of [manual.skipped, automatic.omittedUrls]) {
      assert.match(skipped[0].reason, /HTTP authentication/);
    }
  }
  source.login.httpAuthenticationEnabled = true;
  checkArchiveAndRemoval(vault, findDuplicates(vault)[0], selected, [1]);
});

test("missing, malformed or duplicate IDs anywhere in the export prevent unsafe manual archive advice", () => {
  for (const index of [0, 1]) {
    const vault = createUrlTestVault();
    const check = () => {
      const plan = generateJoinPlan(findDuplicates(vault)[0], 0, [{ entryIndex: 1, uriIndexes: [0] }]);
      const review = prepareManualReview(plan, new Set());
      assert.equal(review.candidates.length, 0);
      assert.match(review.retained[0].reasons.join(" "), /item ID/);
    };
    vault.items[index].id = "aaaaaaaa-1111-4111-8111-111111111111";
    vault.items[4].id = vault.items[index].id.toUpperCase();
    check();
    delete vault.items[index].id;
    check();
    for (const id of ["   ", "abcd"]) {
      vault.items[index].id = id;
      check();
    }
  }
});

test("scope review is per URL and keeps each match rule and the original vault", () => {
  const vault = createUrlTestVault();
  const original = structuredClone(vault);
  const [group] = findDuplicates(vault, "broad");
  assert.deepEqual(group.entries.map(({ index }) => index).sort(), [0, 1, 2, 3]);

  const selection = [
    { entryIndex: 1, uriIndexes: [0] },
    { entryIndex: 2, uriIndexes: [0, 1] },
  ];
  const plan = generateJoinPlan(group, 0, selection);
  assert.deepEqual(plan.ignored.map(entry => entry.index), [3]);
  assert.throws(() => generateJoinPlan(group, 0, [selection[0], selection[0]]), /Invalid join selection/);
  assert.throws(() => generateJoinPlan(group, 0, [{ entryIndex: 0, uriIndexes: [] }]), /Invalid join selection/);
  assert.deepEqual(plan.urlsToAdd.map(url => [url.uri, url.match, requiresReview(url)]), [
    ["https://account.example.com", 0, false],
    ["https://example.net", 0, true],
    ["https://example.org/account", 3, true],
  ]);

  const verifiedOne = new Set([getUrlKey(plan.urlsToAdd[2])]);
  const partial = checkArchiveAndRemoval(vault, group, selection, [1], verifiedOne);
  assert.deepEqual(partial.addedUrls.map(({ uri }) => uri), [
    "https://account.example.com", "https://example.org/account",
  ]);
  assert.deepEqual(partial.retained.map(({ source }) => source.entry.index), [2]);
  assert.equal(partial.newVault.items[0].login.uris.at(-1).match, 3);

  const allVerified = new Set(plan.urlsToAdd.map(getUrlKey));
  const complete = prepareAutomaticJoin(vault, group, 0, selection, allVerified, { action: "remove" });
  assert.deepEqual(complete.removed.map(({ entry }) => entry.index), [1, 2]);
  assert.deepEqual(complete.newVault.items[2], original.items[4]);
  assert.deepEqual(vault, original);
  assert.throws(() => prepareAutomaticJoin(complete.newVault, group, 0, selection), /changed|no longer/i);
});

test("schemeless websites with redirect URLs match only on their own host", () => {
  const items = createUrlTestVault().items.slice(0, 2);
  const source = items[1].login.uris[0];
  source.uri = "account.example.com/sign-in?next=https://demo.net/portal";
  const [group] = findDuplicates({ items });
  assert.equal(group.sharesDomain, true);
  const [proposal] = generateJoinPlan(group, 0, [{ entryIndex: 1, uriIndexes: [0] }]).urlsToAdd;
  assert.equal(requiresReview(proposal), true);
  for (const address of ["demo.net/?next=https://example.com", "ftp://example.com", "androidapp://example.com"]) {
    source.uri = address;
    assert.deepEqual(findDuplicates({ items }), []);
  }
});

test("exact domain links can form a group without a domain shared by every login", () => {
  const items = createUrlTestVault().items.slice(0, 3);
  const urls = ["https://example.com", "https://www.example.com", "https://demo.net"];
  items[0].login.uris = [{ uri: urls[0] }, { uri: urls[1] }];
  items[1].login.uris = [{ uri: urls[1] }, { uri: urls[2] }];
  items[2].login.uris = [{ uri: urls[2] }];
  const [chain] = findDuplicates({ items });
  assert.equal(chain.entries.length, 3);
  assert.ok(chain.matches.every(link => link.domain.type === "same-domain"));
  assert.equal(chain.sharesDomain, false);
  items[2].login.uris.push({ uri: urls[0] });
  assert.equal(findDuplicates({ items })[0].sharesDomain, true);
});

test("transitive grouping does not establish scope at an indirectly matched URL", () => {
  const entries = createUrlTestVault().items.slice(0, 3);
  const urls = ["https://example.com", "https://example-through.net", "https://through.org"];
  entries.forEach((item, index) => {
    item.login.uris = [{ uri: urls[index], match: 0 }];
  });

  const vault = { items: entries };
  const [group] = findDuplicates(vault, "broad");
  assert.equal(group.entries.length, 3);
  assert.deepEqual(group.matches.map(({ a, b }) => [a, b]).sort(), [[0, 1], [1, 2]]);

  const [proposal] = generateJoinPlan(group, 0, [{ entryIndex: 2, uriIndexes: [0] }]).urlsToAdd;
  assert.equal(proposal.uri, "https://through.org");
  assert.equal(requiresReview(proposal), true);
});

test("requires review for unknown or broad scope, and keeps hosts separate", () => {
  const vault = createUrlTestVault();
  const [main, source] = vault.items;
  main.login.uris[0].match = 1;
  source.login.uris = [
    { uri: "https://example.com/safe", match: 3 },
    { uri: "https://account.example.com", match: 1 },
    { uri: "https://example.com/broader", match: 0 },
    { uri: "androidapp://org.example", match: null },
    { uri: "https://example.com/.*", match: 4 },
    { uri: "https://example.com/default", match: null },
    { uri: "https://example.com/prefix", match: 2 },
    { uri: "https://example.com/never", match: 5 },
    { uri: "example.com/path", match: 3 },
  ];
  const [group] = findDuplicates(vault);
  const plan = generateJoinPlan(group, 0, [
    { entryIndex: 1, uriIndexes: [0, 1, 2, 3, 4, 5, 6, 7, 8] },
  ]);
  assert.deepEqual(plan.urlsToAdd.map(requiresReview), [
    false, true, true, true, true, true, true, true, true,
  ]);
});

for (const reason of ["Contains TOTP", "Contains passkeys"]) {
  test(`${reason}: both modes require URL approval and keep the source active`, () => {
    const vault = createDemoVault();
    // This same-domain login has no other reason to require review or prevent removal.
    const source = vault.items[1];
    if (reason === "Contains passkeys") {
      delete source.login.totp;
      source.login.fido2Credentials = [{ credentialId: "synthetic-credential" }];
    }
    const [group] = findDuplicates(vault);
    const selection = [{ entryIndex: 1, uriIndexes: [0] }];
    const plan = generateJoinPlan(group, 0, selection);
    assert.deepEqual(plan.urlsToAdd[0].warnings, [reason]);
    assert.equal(prepareManualReview(plan, new Set()).urls.length, 0);
    assert.ok(prepareAutomaticJoin(vault, group, 0, selection).newVault === vault);

    const verified = new Set([getUrlKey(plan.urlsToAdd[0])]);
    const manual = prepareManualReview(plan, verified);
    assert.equal(manual.urls.length, 1);
    assert.equal(manual.candidates.length, 0);
    assert.deepEqual(manual.retained[0].reasons, [reason]);
    const result = checkArchiveAndRemoval(vault, group, selection, [], verified);
    assert.equal(result.addedUrls.length, 1);
    assert.deepEqual(result.retained[0].reasons, [reason]);
    assert.equal(result.newVault.items[0].login.fido2Credentials?.length ?? 0, 0);
    assert.ok(result.newVault.items[0].login.totp == null);
  });
}

test("only nonempty passkey lists protect a source even when URLs and passkeys match", () => {
  const vault = createUrlTestVault();
  const [main, source] = vault.items;
  vault.items = [main, source];
  main.login.fido2Credentials = [{ credentialId: "shared" }];
  source.login.uris = structuredClone(main.login.uris);
  const selection = [{ entryIndex: 1, uriIndexes: [0] }];
  for (const credentials of [null, [], structuredClone(main.login.fido2Credentials)]) {
    source.login.fido2Credentials = credentials;
    const [group] = findDuplicates(vault);
    const plan = generateJoinPlan(group, 0, selection);
    assert.equal(plan.urlsToAdd.length, 0);
    const eligible = credentials?.length ? [] : [1];
    assert.equal(prepareManualReview(plan, new Set()).candidates.length, eligible.length);
    checkArchiveAndRemoval(vault, group, selection, eligible);
  }
});

test("hidden backups preserve full passkeys and TOTP while archive approval stays per login", () => {
  const vault = createDemoVault();
  const [main, first, , second] = vault.items;
  delete second.syntheticMetadata;
  delete first.login.totp;
  main.login.totp = "existing";
  const [shared] = second.login.fido2Credentials;
  const extra = { ...shared, credentialId: "extra", future: { preserve: true } };
  const existing = { ...shared, credentialId: "existing" };
  main.login.fido2Credentials = [{ ...shared, credentialId: "main" }];
  first.login.fido2Credentials = [shared, extra, existing];
  main.fields = first.fields = second.fields = [{ name: "Passkey backup · 12345678-aaaa", type: 1, value: JSON.stringify(existing) }];
  const original = JSON.stringify(vault);
  const [group] = findDuplicates(vault);
  const selection = [1, 3].map(entryIndex => ({ entryIndex, uriIndexes: [0] }));
  const verified = new Set(generateJoinPlan(group, 0, selection).urlsToAdd.map(getUrlKey));
  const join = options => prepareAutomaticJoin(vault, group, 0, selection, verified, {
    passkeys: backupPasskeys("1:0", "1:1", "1:2", "3:0"), backupSources: new Map([[3, "01234567-abcd"]]), ...options,
  });

  const preview = join();
  assert.deepEqual(preview.passkeys.filter(key => key.fieldName).map(key => key.id), ["1:0", "1:1"]);
  const [firstSummary, secondSummary] = summarizeJoin(preview).sources;
  assert.deepEqual(preview.keptPasskeyNumbers, [1]);
  assert.deepEqual(preview.passkeys.map(key => key.number), [2, 3, 4, 2]);
  assert.deepEqual(firstSummary.reused, ["Passkey 4 uses existing backup"]);
  assert.deepEqual(secondSummary.reused, ["Passkey 2 shares new backup"]);
  assert.deepEqual(firstSummary.transfers.filter(t => t.kind === "passkey"), [
    { kind: "passkey", label: "Passkeys 2, 3 backed up" },
  ]);
  assert.ok(!secondSummary.transfers.some(t => t.kind === "passkey"));
  assert.deepEqual([...preview.archiveChoices.keys()].map(s => s.entry.index), [1, 3]);
  assert.equal(preview.archived.length, 0);
  const kept = preview.newVault.items[0];
  assert.ok(kept.login.totp === main.login.totp && kept.login.fido2Credentials === main.login.fido2Credentials);
  assert.ok(kept.fields[0] === main.fields[0]);
  const added = kept.fields.slice(1);
  assert.equal(added.length, 3);
  assert.equal(new Set(added.map(field => field.name)).size, 3);
  assert.ok(added.every(field => field.type === 1 && field.linkedId === null));
  const fields = comparisonRows(findDuplicates(preview.newVault)[0], true).find(row => row.name === "Custom fields");
  const backups = fields.cells[0].slice(1);
  assert.equal(backups.length, 3);
  assert.ok(backups.every(cell => cell.label.includes("backup") && !cell.id && !cell.detail));
  for (const value of [JSON.stringify(shared), JSON.stringify(extra), second.login.totp]) {
    assert.ok(added.some(field => field.value === value));
  }
  const archiveApprovals = new Set([3]);
  const result = join({ archiveApprovals });
  assert.deepEqual(result.archived.map(s => s.entry.index), [3]);
  assert.ok(result.newVault.items[1] === first);
  assert.ok(result.newVault.items[3].archivedDate && result.newVault.items[3].login === second.login);
  assert.equal(join({ action: "remove" }).removed.length, 0);
  for (const action of ["keep", "remove"]) {
    assert.throws(() => join({ action, archiveApprovals }), /archive approval/i);
  }
  assert.ok(JSON.stringify(vault) === original);
});

test("backup archive requires all credentials, verified URLs and no other retention reasons", () => {
  const vault = createDemoVault();
  const [main, , , source] = vault.items;
  main.login.totp = "existing";
  const selection = [{ entryIndex: 3, uriIndexes: [0] }];
  const verified = new Set([getUrlKey(source.login.uris[0])]);
  const join = (options, urls = verified) => prepareAutomaticJoin(vault, findDuplicates(vault)[0], 0, selection, urls, {
    backupSources: new Map([[3, "totp"]]), passkeys: backupPasskeys("3:0"),
    archiveApprovals: new Set([3]), ...options,
  });
  assert.throws(() => join(), /archive approval/i);
  delete source.syntheticMetadata;
  assert.throws(() => join({}, new Set()), /archive approval/i);
  assert.throws(() => join({ backupSources: new Map() }), /archive approval/i);
  assert.throws(() => join({ passkeys: new Map() }), /archive approval/i);
  assert.equal(join().archived.length, 1);
  main.login.totp = null;
  const active = { backupSources: new Map(), totp: { sourceIndex: 3 } };
  assert.equal(join({ ...active, archiveApprovals: new Set() }).archived.length, 0);
  const result = join(active);
  assert.ok(result.archived.length === 1 && result.newVault.items[0].login.totp === source.login.totp);
  assert.equal(result.removed.length, 0);
  main.login.totp = "existing";
  delete source.login.fido2Credentials;
  assert.equal(join({ passkeys: new Map() }).archived.length, 1);
});

test("an active passkey can be chosen independently of backups and URL approvals", () => {
  const vault = createPasskeyVault();
  const [main, work] = vault.items;
  main.login.fido2Credentials = [];
  const [first, second] = work.login.fido2Credentials;
  second.future = { preserve: true };
  const original = JSON.stringify(vault);
  const selection = [{ entryIndex: 1, uriIndexes: [0] }];
  const verified = new Set([getUrlKey(work.login.uris[0])]);
  const active = { action: "active" };
  const passkeys = new Map([["1:1", active]]);
  const archiveApprovals = new Set([1]);
  const join = (options, urls = verified) => prepareAutomaticJoin(vault, findDuplicates(vault)[0], 0,
    selection, urls, { passkeys, ...options });

  const partial = join({}, new Set());
  assert.deepEqual(partial.passkeys.map(key => [key.id, key.action]), [["1:0", "unchanged"], ["1:1", "active"]]);
  const kept = partial.newVault.items[0];
  assert.ok(JSON.stringify(kept.login.fido2Credentials) === JSON.stringify([second]));
  assert.equal(kept.login.uris.length, 1);
  assert.equal(kept.fields?.length ?? 0, 0);
  assert.ok(partial.newVault.items[1] === work);
  assert.throws(() => join({ archiveApprovals }), /archive approval/i);

  passkeys.set("1:0", { action: "backup", id: "first" });
  assert.throws(() => join({ archiveApprovals }, new Set()), /archive approval/i);
  assert.equal(join().archived.length, 0);
  assert.equal(join({ action: "remove" }).removed.length, 0);
  const result = join({ archiveApprovals });
  const [updated, archived] = result.newVault.items;
  assert.ok(archived.archivedDate && archived.login === work.login);
  assert.ok(JSON.stringify(updated.login.fido2Credentials) === JSON.stringify([second]));
  assert.ok(updated.fields.length === 1 && updated.fields[0].type === 1 && updated.fields[0].value === JSON.stringify(first));
  assert.ok(JSON.stringify(vault) === original);
  work.extra = "must stay active";
  assert.throws(() => join({ archiveApprovals }), /archive approval/i);
});

test("archiving a passkey login also requires covering its TOTP, and removal stays blocked", () => {
  const vault = createPasskeyVault();
  const [main, , phone] = vault.items;
  delete main.login.fido2Credentials;
  const selection = [{ entryIndex: 2, uriIndexes: [0] }];
  const verified = new Set([getUrlKey(phone.login.uris[0])]);
  const join = options => prepareAutomaticJoin(vault, findDuplicates(vault)[0], 0, selection, verified, {
    passkeys: new Map([["2:0", { action: "active" }]]), ...options,
  });
  const archiveApprovals = new Set([2]);
  const backupSources = new Map([[2, "phone"]]);
  assert.throws(() => join({ archiveApprovals }), /archive approval/i);
  assert.equal(join({ backupSources }).archived.length, 0);
  assert.equal(join({ backupSources, archiveApprovals }).archived.length, 1);
  delete main.login.totp;
  assert.equal(join({ action: "remove", totp: { sourceIndex: 2, approvedAction: "remove" } }).removed.length, 0);
});

test("an active passkey needs an empty slot, one valid selection and matching account and HTTPS sites", () => {
  const vault = createPasskeyVault();
  const [main, work] = vault.items;
  const key = work.login.fido2Credentials[0];
  const join = (...ids) => prepareAutomaticJoin(vault, findDuplicates(vault)[0], 0,
    [{ entryIndex: 1, uriIndexes: [0] }], new Set([getUrlKey(work.login.uris[0])]), {
      passkeys: new Map(ids.map(id => [id, { action: "active" }])),
    });
  assert.throws(() => join("1:0"), /passkey/i);
  delete main.login.fido2Credentials;
  assert.throws(() => join("1:0", "1:1"), /passkey/i);
  assert.throws(() => join("1:2"), /passkey/i);
  assert.throws(() => join("2:0"), /passkey/i);
  for (const field of ["keyType", "keyAlgorithm", "keyCurve", "counter", "discoverable", "creationDate"]) {
    const before = key[field];
    delete key[field];
    assert.throws(() => join("1:0"), /passkey/i, field);
    key[field] = before;
  }
  for (const [object, field, value] of [
    [key, "userName", "another-account"], [key, "rpId", "work.example.com"], [key, "rpId", "ample.com"],
    [work.login.uris[0], "uri", "http://work.example.com"], [main.login.uris[0], "uri", "http://example.com"],
  ]) {
    const before = object[field];
    object[field] = value;
    assert.ok(join().passkeys[0].activeReason, field);
    assert.throws(() => join("1:0"), /passkey/i, field);
    object[field] = before;
  }
  delete key.userName;
  assert.equal(join("1:0").passkeys[0].action, "active");
});

test("a blocked key prevents archiving while eligible keys can still be backed up individually", () => {
  for (const block of ["incomplete", "too large", "organization", "collection", "reprompt"]) {
    const vault = createPasskeyVault();
    const [main, source] = vault.items;
    delete main.login.fido2Credentials;
    const keys = source.login.fido2Credentials;
    if (block === "incomplete") keys[1].keyValue = " ";
    if (block === "too large") keys[1].keyValue = "é".repeat(1801);
    if (block === "organization") source.organizationId = "other";
    if (block === "collection") source.collectionIds = ["other"];
    if (block === "reprompt") source.reprompt = 1;
    const [group] = findDuplicates(vault);
    const verified = new Set([getUrlKey(source.login.uris[0])]);
    const join = passkeys => prepareAutomaticJoin(vault, group, 0,
      [{ entryIndex: 1, uriIndexes: [0] }], verified, { passkeys });
    assert.ok(join().passkeys[1].backupReason, block);
    assert.throws(() => join(backupPasskeys("1:0", "1:1")), /passkey/i, block);
    if (block !== "too large") assert.throws(() => join(new Map([["1:1", { action: "active" }]])), /passkey/i, block);
    if (block === "incomplete" || block === "too large") {
      const partial = join(backupPasskeys("1:0"));
      assert.equal(partial.newVault.items[0].fields.length, 1);
      assert.equal(partial.archiveChoices.size, 0);
      assert.ok(partial.newVault.items[1] === source);
    }
  }
});

test("a TOTP-only join copies the exact setup URI and keeps the source by default", async () => {
  const vault = createDemoVault();
  const [main, source] = vault.items;
  source.login.uris = structuredClone(main.login.uris);
  source.login.totp = "otpauth://totp/Example?secret=ABCD2345ABCD2345&digits=8&period=60";
  const original = structuredClone(vault);
  const [group] = findDuplicates(vault);
  const selection = [{ entryIndex: 1, uriIndexes: [] }];
  const plan = generateJoinPlan(group, 0, selection);
  assert.equal(prepareManualReview(plan, new Set()).candidates.length, 0);
  assert.equal(prepareAutomaticJoin(vault, group, 0, selection).newVault, vault);

  const copy = prepareAutomaticJoin(vault, group, 0, selection, new Set(), { totp: { sourceIndex: 1 } });
  assert.equal(copy.totp.canArchiveOrRemove, true);
  assert.equal(copy.newVault.items[0].login.totp, source.login.totp);
  assert.equal(copy.newVault.items[1], source);
  assert.equal(copy.removed.length, 0);

  const move = prepareAutomaticJoin(vault, group, 0, selection, new Set(), {
    action: "remove", totp: { sourceIndex: 1, approvedAction: "remove" },
  });
  assert.deepEqual(move.removed.map(s => s.entry.index), [1]);
  assert.equal(move.newVault.items[0].login.totp, source.login.totp);
  assert.deepEqual(vault, original);
  const password = "Synthetic TOTP export";
  const encrypted = await runCryptoInWorker({ mode: "encrypt", json: JSON.stringify(move.newVault), password });
  assert.equal(encrypted.ok, true);
  const reopened = await runCryptoInWorker({ mode: "decrypt", json: encrypted.value, password });
  assert.equal(reopened.ok, true);
  assert.deepEqual(JSON.parse(reopened.value), move.newVault);
});

test("TOTP archive or removal approval cannot bypass any other retention check", () => {
  for (const block of ["extra data", "passkey", "password", "unverified URL", "newer"]) {
    const vault = createDemoVault();
    const source = vault.items[3];
    if (block !== "extra data") delete source.syntheticMetadata;
    if (block !== "passkey") delete source.login.fido2Credentials;
    if (block === "password") source.login.password = "different";
    if (block === "newer") source.revisionDate = "2026-01-01T00:00:00Z";
    const [group] = findDuplicates(vault);
    const selection = [{ entryIndex: 3, uriIndexes: [0] }];
    const verified = new Set(block === "unverified URL" ? [] : [getUrlKey(source.login.uris[0])]);
    for (const action of ["archive", "remove"]) {
      const result = prepareAutomaticJoin(vault, group, 0, selection, verified, {
        action, totp: { sourceIndex: 3, approvedAction: action },
      });
      assert.equal(result.newVault.items[0].login.totp, source.login.totp);
      assert.equal(result.totp.canArchiveOrRemove, false, block);
      assert.equal(result.newVault.items[3], source, block);
      assert.equal(result.removed.length + result.archived.length, 0);
    }
  }
});

test("only a selected TOTP can transfer and no existing key or access boundary is overwritten", () => {
  const vault = createDemoVault();
  const [main, source] = vault.items;
  source.login.totp = "synthetic-key";
  source.login.uris = structuredClone(main.login.uris);
  const selection = [{ entryIndex: 1, uriIndexes: [] }, { entryIndex: 3, uriIndexes: [] }];
  const join = sourceIndex => prepareAutomaticJoin(vault, findDuplicates(vault)[0], 0, selection,
    new Set(), { action: "remove", totp: { sourceIndex, approvedAction: "remove" } });
  const result = join(1);
  assert.equal(result.newVault.items[0].login.totp, source.login.totp);
  assert.deepEqual(result.removed.map(s => s.entry.index), [1]);
  assert.equal(result.retained[0].source.entry.index, 3);
  assert.throws(() => join(2), /TOTP/);
  main.login.totp = "another-key";
  assert.throws(() => join(1), /TOTP/);
  main.login.totp = source.login.totp;
  checkArchiveAndRemoval(vault, findDuplicates(vault)[0], selection, []);
  assert.deepEqual(join(1).removed.map(s => s.entry.index), [1]);
  main.login.totp = null;
  source.organizationId = "different";
  assert.throws(() => join(1), /TOTP/);
  source.organizationId = null;
  source.collectionIds = ["different"];
  assert.throws(() => join(1), /TOTP/);
  source.collectionIds = null;
  source.reprompt = 1;
  assert.throws(() => join(1), /TOTP/);
  main.login.totp = "another-key";
  assert.throws(() => prepareAutomaticJoin(vault, findDuplicates(vault)[0], 0, selection, new Set(), {
    backupSources: new Map([[1, "backup"]]),
  }), /TOTP backup/);
});

test("both previews count the skipped conflict alongside the added URL and preserve unsupported rules", () => {
  const vault = createUrlTestVault();
  const [main, source] = vault.items;
  const uri = main.login.uris[0].uri;
  source.login.uris.push(
    { uri, match: 3 },
    { uri: "https://example.com/future", match: 99, future: { preserve: true } },
  );
  const [group] = findDuplicates(vault);
  const selection = [{ entryIndex: 1, uriIndexes: [0, 1] }];
  const result = checkArchiveAndRemoval(vault, group, selection, []);
  const manual = prepareManualReview(generateJoinPlan(group, 0, selection), new Set());
  assert.equal(result.addedUrls.length, 1);
  assert.equal(manual.urls.length, 1);
  for (const skipped of [manual.skipped, result.omittedUrls]) {
    assert.equal(skipped.length, 2);
    assert.equal(skipped.find(s => s.url.uri === uri).reason, "Conflicting URL match detection rules");
    assert.equal(skipped.find(s => s.url.match === 99).reason, "Unsupported URL record");
  }
  assert.equal(result.newVault.items[1], source);
  assert.ok(result.retained[0].reasons.includes("Conflicting URL match detection rules"));
  assert.ok(result.retained[0].reasons.includes("Contains unsupported URL records"));
});

test("website comparisons and joins agree on default rules and URL metadata", () => {
  const vault = createUrlTestVault();
  vault.items = vault.items.slice(0, 2);
  const [main, source] = vault.items;
  const uri = "https://example.com";
  const other = { uri: uri + "/account", match: 3 };
  const first = { uri, metadata: { enabled: true, ids: [1, 2] } };
  const second = { metadata: { ids: [1, 2], enabled: true }, match: null, uri };
  main.login.uris = [first, other];
  source.login.uris = [second, other];
  const [group] = findDuplicates(vault);
  const websites = differences => comparisonRows(group, differences).find(row => row.name === "Websites");
  const selection = [{ entryIndex: 1, uriIndexes: [0, 1] }];
  assert.equal(websites(true), undefined);
  assert.equal(websites(false).cells[0][0].detail, first);
  assert.equal(websites(false).cells[1][0].detail, second);
  checkArchiveAndRemoval(vault, group, selection, [1]);
  assert.ok(!Object.hasOwn(first, "match"));
  source.login.uris.reverse();
  assert.ok(websites(true));
  source.login.uris.reverse();
  second.metadata.ids.reverse();
  assert.ok(websites(true));
  checkArchiveAndRemoval(vault, group, selection, []);
});

test("URL property conflicts count only the source whose record differs", () => {
  const vault = createUrlTestVault();
  const [main, source, other] = vault.items;
  const [address] = main.login.uris;
  source.login.uris.push({ ...address, metadata: 2 });
  other.login.uris = [{ ...address }];
  const selected = [{ entryIndex: 1, uriIndexes: [0, 1] }, { entryIndex: 2, uriIndexes: [0] }];
  const [group] = findDuplicates(vault);
  const result = checkArchiveAndRemoval(vault, group, selected, [2]);
  const manual = prepareManualReview(generateJoinPlan(group, 0, selected), new Set());
  for (const skipped of [manual.skipped, result.omittedUrls]) {
    assert.equal(skipped.length, 1);
    assert.match(skipped[0].reason, /URL properties differ/);
    assert.deepEqual([...skipped[0].url.sources].map(s => s.entry.index), [1]);
  }
});

test("shared URL numbers identify each distinct addition across all sources", () => {
  const groupSummary = paths => {
    const template = createUrlTestVault().items[0];
    const vault = { items: ["main", ...paths].map((path, i) => ({
      ...template, name: "Login " + i,
      login: { ...template.login, uris: [{ uri: "https://example.com/" + path, match: 0 }] },
    })) };
    const join = prepareAutomaticJoin(vault, findDuplicates(vault)[0], 0,
      paths.map((_, i) => ({ entryIndex: i + 1, uriIndexes: [0] })));
    const summary = summarizeJoin(join);
    assert.equal(summary.urlCount, join.newVault.items[0].login.uris.length - 1);
    assert.doesNotMatch(JSON.stringify(summary), /https:/);
    return summary.sources.map(s => s.transfers[0].label);
  };
  assert.deepEqual(groupSummary(["a", "a", "a", "a"]), Array(4).fill("Shared URL 1"));
  assert.deepEqual(groupSummary(["a", "b", "a", "b"]), ["Shared URL 1", "Shared URL 2", "Shared URL 1", "Shared URL 2"]);
});

test("both join modes block an address with an unsupported rule on the kept login", () => {
  const vault = createUrlTestVault();
  const [main, source] = vault.items;
  const address = source.login.uris[0];
  main.login.uris.push({ ...address, match: 99, extra: true });
  const selected = [{ entryIndex: 1, uriIndexes: [0] }];
  const verified = new Set([getUrlKey(address)]);
  const [group] = findDuplicates(vault);
  const manual = prepareManualReview(generateJoinPlan(group, 0, selected), verified);
  const automatic = checkArchiveAndRemoval(vault, group, selected, [], verified);
  assert.equal(manual.urls.length, 0);
  assert.equal(manual.candidates.length, 0);
  assert.equal(automatic.newVault, vault);
  for (const review of [manual, automatic]) {
    assert.ok(review.retained[0].reasons.includes("Conflicting URL match detection rules"));
  }
});

test("repeated URL records must agree within a source and across sources", () => {
  const vault = createUrlTestVault();
  const record = vault.items[1].login.uris[0];
  record.extra = 1;
  const repeated = { ...record };
  const other = { ...record };
  vault.items[1].login.uris.push(repeated);
  vault.items[2].login.uris = [other];
  const selection = [{ entryIndex: 1, uriIndexes: [0, 1] }, { entryIndex: 2, uriIndexes: [0] }];
  const [group] = findDuplicates(vault);
  for (const conflicting of [repeated, other]) {
    conflicting.extra = 2;
    const result = checkArchiveAndRemoval(vault, group, selection, []);
    assert.equal(result.newVault, vault);
    assert.equal(result.omittedUrls[0].reason, "Conflicting additional URL properties");
    conflicting.extra = 1;
  }
  const result = checkArchiveAndRemoval(vault, group, selection, [1, 2]);
  assert.equal(result.addedUrls.length, 1);
  assert.equal(result.newVault.items[1].archivedDate, result.newVault.items[2].archivedDate);
  assert.deepEqual(result.newVault.items[0].login.uris.at(-1), record);
});

test("successful export records the captured snapshot, even after later edits or undo", () => {
  const original = createDemoVault();
  const first = { ...original, items: original.items.slice(1) };
  const second = { ...first, items: first.items.slice(1) };
  const state = { original, current: second, lastExportedVault: null, isDemo: true };

  assert.equal(hasUnexportedVaultChanges(state), true);
  const savedFirst = recordVaultExport(state, original, first);
  assert.equal(savedFirst.lastExportedVault, first);
  assert.equal(hasUnexportedVaultChanges(savedFirst), true);
  assert.equal(hasUnexportedVaultChanges({ ...savedFirst, current: first }), false);
  assert.equal(hasUnexportedVaultChanges(recordVaultExport(state, original, second)), false);
  assert.equal(recordVaultExport(state, createDemoVault(), first), state);
  assert.equal(hasUnexportedVaultChanges({ ...state, current: original }), false);
});

test("undo and repeat a saved removal only warns when the resulting JSON differs", () => {
  const original = createUrlTestVault();
  const [group] = findDuplicates(original);
  const remove = () => prepareAutomaticJoin(original, group, 0,
    [{ entryIndex: 1, uriIndexes: [0] }], new Set(), { action: "remove" }).newVault;
  const lastExportedVault = remove();
  assert.equal(lastExportedVault.items.length, original.items.length - 1);
  assert.equal(hasUnexportedVaultChanges({ original, lastExportedVault, current: original }), true);
  const current = remove();
  assert.ok(current.items[0] !== lastExportedVault.items[0]);
  assert.equal(hasUnexportedVaultChanges({ original, lastExportedVault, current }), false);
  const edited = { ...current, items: current.items.with(0, { ...current.items[0], notes: "A different note" }) };
  assert.equal(hasUnexportedVaultChanges({ original, lastExportedVault, current: edited }), true);
  const changedFolders = { ...current, folders: [{ name: "A different folder" }] };
  assert.equal(hasUnexportedVaultChanges({ original, lastExportedVault, current: changedFolders }), true);
});

test("manual review, archive and removal account for additional item, login and URL properties", () => {
  const selected = [{ entryIndex: 1, uriIndexes: [0] }];
  for (const location of ["item", "login", "existing URL", "new URL", "matching URL"]) {
    const vault = createUrlTestVault();
    const [main, source] = vault.items;
    if (location !== "new URL") source.login.uris = structuredClone(main.login.uris);
    const record = location === "item" ? source : location === "login" ? source.login : source.login.uris[0];
    record.extra = { preserve: true };
    if (location === "matching URL") main.login.uris[0].extra = structuredClone(record.extra);
    const [group] = findDuplicates(vault);
    const plan = generateJoinPlan(group, 0, selected);
    const manual = prepareManualReview(plan, new Set());
    assert.equal(manual.candidates.length, Number(location === "matching URL"), location);
    const eligible = ["new URL", "matching URL"].includes(location) ? [1] : [];
    const automatic = checkArchiveAndRemoval(vault, group, selected, eligible);
    if (location === "new URL") {
      assert.deepEqual(automatic.newVault.items[0].login.uris.at(-1), record);
    }
  }
});

test("source data that would be lost blocks manual advice, archive and removal", () => {
  const selected = [{ entryIndex: 1, uriIndexes: [0] }];
  for (const data of [
    { notes: "Only on this login" },
    { fields: [{ name: "Extra", value: "Synthetic", type: 0 }] },
    { passwordHistory: [{ password: "Synthetic" }] },
    { reprompt: 1 },
    { attachments: [{ id: "attachment" }] },
    { organizationId: "other" },
    { collectionIds: ["other"] },
  ]) {
    const vault = createUrlTestVault();
    const source = vault.items[1];
    Object.assign(source, data);
    const [group] = findDuplicates(vault);
    const verified = new Set([getUrlKey(source.login.uris[0])]);
    const manual = prepareManualReview(generateJoinPlan(group, 0, selected), verified);
    assert.equal(manual.candidates.length, 0, Object.keys(data)[0]);
    checkArchiveAndRemoval(vault, group, selected, [], verified);
  }
});

test("complete custom fields copy by default while only approved archives append distinct notes", () => {
  const vault = createUrlTestVault();
  const [main, first, second] = vault.items;
  main.notes = "Original";
  first.notes = second.notes = "Extra\n  line 2 ";
  const existing = { name: "Reference", type: 0, value: "demo" };
  const hidden = { name: "Private", type: 1, value: "sample", linkedId: null, future: { keep: true } };
  const linked = { name: "Account", type: 3, value: null, linkedId: 100 };
  main.fields = [existing];
  first.fields = [{ value: "demo", type: 0, name: "Reference" }, hidden];
  second.fields = [hidden, linked];
  first.login.uris = second.login.uris = main.login.uris;
  const original = structuredClone(vault);
  const [group] = findDuplicates(vault);
  const selected = [1, 2].map(entryIndex => ({ entryIndex, uriIndexes: [] }));
  const join = (indexes, action) => prepareAutomaticJoin(vault, group, 0, selected, new Set(), {
    archiveApprovals: new Set(indexes), action,
  });
  const preview = join([]);
  assert.deepEqual(preview.newVault.items[0], { ...main, fields: [existing, hidden, linked] });
  assert.deepEqual([...preview.archiveChoices.values()], [{ notes: true }, { notes: true }]);
  assert.deepEqual([...preview.customFields.values()].map(choice => [choice.count, choice.skipped]), [[1, 0], [1, 0]]);
  for (const action of ["remove", "keep"]) {
    assert.deepEqual(join([], action).newVault, preview.newVault);
    assert.throws(() => join([1], action), /archive approval/i);
  }
  const partial = join([2]);
  assert.equal(partial.newVault.items[1], first);
  assert.deepEqual(partial.archiveChoices.get(partial.plan.sources[0]), { notes: false });
  const next = prepareAutomaticJoin(partial.newVault, findDuplicates(partial.newVault)[0], 0, [selected[0]],
    new Set(), { archiveApprovals: new Set([1]) });
  assert.equal(next.newVault.items[0], partial.newVault.items[0], "A later join should reuse the same note and fields");
  const result = join([1, 2]);
  const [kept, ...sources] = result.newVault.items;
  assert.equal(kept.notes, main.notes + "\n\n" + first.notes);
  assert.deepEqual(kept.fields, [existing, hidden, linked]);
  for (const [index, archived] of sources.slice(0, 2).entries()) {
    assert.ok(archived.archivedDate);
    assert.deepEqual(archived, { ...original.items[index + 1], archivedDate: archived.archivedDate });
  }
  assert.deepEqual(vault, original);
});

test("the summary follows note approval order independently of field copies", () => {
  const vault = createUrlTestVault();
  const [main, first, second] = vault.items;
  first.login.uris = second.login.uris = main.login.uris;
  first.notes = "First";
  second.notes = "Second";
  first.fields = [{ name: "Extra", type: 0, value: "Sample" }];
  const selected = [1, 2].map(entryIndex => ({ entryIndex, uriIndexes: [] }));
  for (const order of [[1, 2], [2, 1]]) {
    const result = prepareAutomaticJoin(vault, findDuplicates(vault)[0], 0, selected, new Set(), {
      archiveApprovals: new Set(order),
    });
    const appended = order.map(index => vault.items[index].notes).join("\n\n");
    assert.ok(result.newVault.items[0].notes.endsWith(appended));
    const labels = summarizeJoin(result).sources.map(s => s.transfers.find(t => t.kind === "notes").label);
    assert.deepEqual(order.map(index => labels[index - 1]), ["Notes 1 of 2", "Notes 2 of 2"]);
  }
});

test("partial field copies preserve the original through export and block both archiving and removal", async () => {
  const vault = createUrlTestVault();
  const [main, source] = vault.items;
  source.login.uris = main.login.uris;
  source.notes = "Source note";
  main.fields = [{ name: "Existing", type: 0, value: "unchanged" }];
  const extra = { name: "Extra", type: 1, value: "synthetic", linkedId: null };
  source.fields = [...main.fields, extra, { name: "Another", type: 0, value: "other" }];
  const original = structuredClone(vault);
  const [group] = findDuplicates(vault);
  const join = (excluded, action = "archive", approve = false) => prepareAutomaticJoin(vault, group, 0,
    [{ entryIndex: 1, uriIndexes: [] }], new Set(), {
      action, excludedFields: new Set(excluded), archiveApprovals: new Set(approve ? [1] : []),
    });

  const partial = [getFieldKey(1, 2)];
  for (const action of ["archive", "keep", "remove"]) {
    const result = join(partial, action);
    assert.deepEqual(result.newVault.items[0], { ...main, fields: [...main.fields, extra] });
    assert.equal(result.newVault.items[1], source);
    assert.equal(result.removed.length + result.archived.length, 0);
    assert.equal(result.archiveChoices.size, 0);
    assert.match(result.retained[0].reasons.join(" "), /1 custom field skipped/i);
    assert.deepEqual(summarizeJoin(result).sources[0].transfers, [{ kind: "fields", label: "1 custom field" }]);
    const skipped = join([getFieldKey(1, 1), getFieldKey(1, 2)], action);
    assert.equal(skipped.newVault, vault);
    assert.match(skipped.retained[0].reasons.join(" "), /2 custom fields skipped/i);
    assert.deepEqual(summarizeJoin(skipped).sources[0].transfers, []);
  }
  assert.throws(() => join(partial, "archive", true), /archive approval/i);
  const json = JSON.stringify(join(partial).newVault);
  const exported = await runCryptoInWorker({ mode: "encrypt", json, password: DEMO_PASSWORD });
  assert.ok(exported.ok);
  const reopened = await runCryptoInWorker({ mode: "decrypt", json: exported.value, password: DEMO_PASSWORD });
  assert.ok(reopened.ok && reopened.value === json);
  const archived = join([], "archive", true);
  assert.deepEqual(archived.newVault.items[0].fields, source.fields);
  assert.ok(archived.newVault.items[0].notes.endsWith(source.notes));
  assert.deepEqual(summarizeJoin(archived).sources[0].transfers.map(t => t.kind), ["notes", "fields"]);
  assert.deepEqual(vault, original);
});

test("same-name fields copy in source order while oversized combined notes still block archiving", () => {
  const vault = createUrlTestVault();
  const [main, first, second] = vault.items;
  first.login.uris = second.login.uris = main.login.uris;
  main.notes = "Original";
  first.notes = "First";
  second.notes = "Second";
  first.fields = [{ name: "PIN", type: 1, value: "one" }];
  second.fields = [{ name: "Extra", type: 0, value: "other" }, { name: " pin ", type: 1, value: "two" }];
  const selected = [1, 2].map(entryIndex => ({ entryIndex, uriIndexes: [] }));
  const join = (...indexes) => prepareAutomaticJoin(vault, findDuplicates(vault)[0], 0, selected, new Set(),
    { archiveApprovals: new Set(indexes) });
  const fields = [...first.fields, second.fields[0], { ...second.fields[1], name: "pin (2)" }];
  assert.deepEqual(join().newVault.items[0].fields, fields);
  for (const index of [1, 2]) {
    const result = join(index);
    assert.deepEqual(result.newVault.items[0].fields, fields);
    assert.equal(result.newVault.items[0].notes, main.notes + "\n\n" + vault.items[index].notes);
    assert.equal(result.archiveChoices.size, 2);
    assert.equal(result.retained.length, 1);
  }
  assert.deepEqual(join(1, 2).newVault.items[0].fields, fields);
  assert.deepEqual(join(2, 1).newVault.items[0].fields, fields);
  const skipped = prepareAutomaticJoin(vault, findDuplicates(vault)[0], 0, selected, new Set(),
    { excludedFields: new Set([getFieldKey(1, 0)]) });
  assert.deepEqual(skipped.newVault.items[0].fields, second.fields);
  assert.equal(skipped.archiveChoices.has(skipped.plan.sources[0]), false);
  main.fields = first.fields;
  assert.equal(join().archiveChoices.size, 2);
  second.fields = [];
  second.notes = "é".repeat(3600);
  assert.equal(join().newVault, vault);
  assert.match(join().retained[1].reasons.join(" "), /too long/);
  assert.throws(() => join(2), /archive approval/i);
});

test("the preview only reports matching credentials for comparable passwords and matching access", () => {
  const vault = createUrlTestVault();
  const [main, source] = vault.items;
  const matches = () => generateJoinPlan(findDuplicates(vault)[0], 0, [{ entryIndex: 1, uriIndexes: [] }])
    .sources[0].credentialsMatch;
  assert.equal(matches(), true);
  source.login.password = "different";
  assert.equal(matches(), false);
  source.login.password = main.login.password;
  source.reprompt = 1;
  assert.equal(matches(), false);
  source.reprompt = main.reprompt;
  source.login.password = main.login.password = "";
  assert.equal(matches(), false);
});

test("copying details still requires matching access, preserved URLs, covered keys and all other archive checks", () => {
  for (const change of [
    { organizationId: "other" }, { reprompt: 1 }, { attachments: [{ id: "attached" }] },
    { passwordHistory: [{ password: "old" }] }, { revisionDate: "2030-01-01T00:00:00Z" },
    { extraData: true }, { login: { password: "other" } }, { login: { totp: "key" } },
    { login: { fido2Credentials: [{}] } }, { login: { uris: [{ uri: "https://account.example.com", match: 3 }] } },
  ]) {
    const vault = createUrlTestVault();
    const [main, source] = vault.items;
    vault.items[1] = {
      ...source, ...change, notes: "Extra", fields: [{ name: "Sample", type: 0, value: "Value" }],
      login: { ...source.login, uris: main.login.uris, ...change.login },
    };
    const join = (...indexes) => prepareAutomaticJoin(vault, findDuplicates(vault)[0], 0,
      [{ entryIndex: 1, uriIndexes: [] }], new Set(), {
        archiveApprovals: new Set(indexes),
      });
    assert.equal(join().archiveChoices.size, 0);
    assert.equal(join().newVault, vault);
    assert.deepEqual(summarizeJoin(join()).sources[0].transfers, []);
    assert.throws(() => join(1), /archive approval/i);
  }
});

test("sub-millisecond revisions protect newer sources and equivalent instants tie", () => {
  const vault = createUrlTestVault();
  vault.items = vault.items.slice(0, 2);
  const [main, source] = vault.items;
  main.revisionDate = "2026-06-20T10:00:00.1231000Z";
  source.revisionDate = "2026-06-20T10:00:00.1239000Z";
  const [group] = findDuplicates(vault);
  const selected = [{ entryIndex: 1, uriIndexes: [0] }];
  assert.deepEqual([...getRecentItems(group)], [1]);
  const dates = comparisonRows(group, true).find(row => row.name === "Last modified");
  assert.notEqual(dates.cells[0][0].label, dates.cells[1][0].label);
  const plan = generateJoinPlan(group, 0, selected);
  assert.equal(prepareManualReview(plan, new Set()).candidates.length, 0);
  checkArchiveAndRemoval(vault, group, selected, []);
  source.revisionDate = "2026-06-20T12:00:00.1231+02:00";
  assert.deepEqual([...getRecentItems(group)], [0, 1]);
  checkArchiveAndRemoval(vault, group, selected, [1]);
  source.revisionDate = "invalid";
  assert.equal(getRevision(group.entries[1]), null);
  assert.deepEqual([...getRecentItems(group)], [0]);
  for (const [a, b] of [[main.revisionDate, "invalid"], [main.revisionDate, "2026-02-30T00:00:00Z"], [undefined, main.revisionDate]]) {
    main.revisionDate = a;
    source.revisionDate = b;
    const manual = prepareManualReview(generateJoinPlan(group, 0, selected), new Set());
    assert.equal(manual.candidates.length, 0);
    assert.match(manual.retained[0].reasons.join(" "), /modification dates/);
    checkArchiveAndRemoval(vault, group, selected, []);
  }
});

test("additional data ignores item and login field order but preserves array order", () => {
  const main = createUrlTestVault().items[0];
  const source = structuredClone(main);
  for (const record of [main, main.login]) Object.assign(record, { one: 1, two: [2, 3] });
  for (const record of [source, source.login]) Object.assign(record, { two: [2, 3], one: 1 });
  const [group] = findDuplicates({ items: [main, source] });
  assert.deepEqual(comparisonRows(group, true), []);
  source.login.two.reverse();
  assert.deepEqual(comparisonRows(group, true).map(row => row.name), ["Additional data"]);
});

test("extra field warnings identify missing and different properties without their values", () => {
  const vault = createUrlTestVault();
  const [main, source] = vault.items;
  main.shared = source.shared = { same: true };
  source.extra = { nested: "private-item" };
  main.login.metadata = "private-main";
  source.login.metadata = "private-login";
  const plan = generateJoinPlan(findDuplicates(vault)[0], 0, [{ entryIndex: 1, uriIndexes: [0] }]);
  assert.deepEqual(plan.sources[0].unmergedFields, [
    { path: "item.extra", missing: true },
    { path: "login.metadata", missing: false },
  ]);
});

test("comparison identifies access, attachment and unknown metadata differences without exposing values", () => {
  const vault = createUrlTestVault();
  const main = vault.items[0];
  const source = structuredClone(main);
  vault.items = [main, source];
  Object.assign(source, {
    folderId: "private-folder", organizationId: "private-organization", collectionIds: ["private-collection"],
    reprompt: 1, attachments: [{ fileName: "private-file" }], extra: "private-data",
  });
  source.login.extra = "private-login";
  main.reprompt = 0;
  main.attachments = [{ fileName: "different-file" }];
  const rows = comparisonRows(findDuplicates(vault)[0], true);
  assert.deepEqual(rows.map(row => row.name), [
    "Folder", "Password reprompt", "Organization", "Collections", "Attachments", "Additional data",
  ]);
  assert.doesNotMatch(JSON.stringify(rows), /private|different-file/);
  for (const row of rows) assert.notDeepEqual(row.cells[0], row.cells[1]);
});

test("indexed scans retain only connecting links and bind groups to the original snapshot", () => {
  const vault = { items: Array.from({ length: 500 }, (_, i) => ({
    type: 1, name: "Login " + i, login: {
      username: "sample", password: "private", totp: "private",
      uris: [{ uri: "https://example.com/" + i }, { uri: "https://example.com" }],
    },
  })) };
  const payload = scanInput(vault);
  assert.doesNotMatch(JSON.stringify(payload), /sample|private/);
  const result = structuredClone(scanDuplicates(structuredClone(payload)));
  const [group] = duplicateGroups(vault, result);
  assert.equal(group.matches.length, 499);
  assert.equal(group.entries.length, 500);
  assert.ok(group.entries.every(entry => entry.item === vault.items[entry.index]));
  assert.ok(group.matches.every(match => match.domain.type === "same-domain"));
});

test("indexed scans preserve direct, fuzzy and transitive matches without merging unrelated logins", () => {
  const login = (...sites) => ({
    name: "Synthetic", type: 1, login: { username: "case", uris: sites.map(site => ({ uri: "https://" + site })) },
  });
  const items = [
    login("alpha.com", "short.net"), login("alpha.org", "short.net"), login("beta-alpha.io"),
    login("a.io"), login("a.com"), login("a.io"), login("xn--bcher-kva.de"), login("bcher-kva.com"),
    login("abcdefghijklmno.com"), login("abcdefghijklmno.net"), login("abcde9876543210.net"),
    login("alpha.com"), login("alpha.com"), login("alpha.com"),
  ];
  items[11].login.username = "Case";
  items[12].deletedDate = "2026-01-01";
  items[13].type = 2;
  const groups = findDuplicates({ items }, "broad");
  assert.deepEqual(groups.map(group => group.entries.map(entry => entry.index)), [[0, 1, 2], [3, 5], [8, 9]]);
  assert.deepEqual(groups[0].matches.map(match => match.domain.type), ["same-domain", "similar-domain"]);
});

test("repeat counts distinguish URLs copied, already kept, shared and skipped before removal", () => {
  const vault = createUrlTestVault();
  const [main, first, second] = vault.items;
  const [kept] = main.login.uris;
  const [added] = first.login.uris;
  added.extra = { nested: [1, 2] };
  first.login.uris = [kept, { ...kept }, added, { ...added }];
  second.login.uris = [{ ...added }];
  const selected = [{ entryIndex: 1, uriIndexes: [0, 1, 2, 3] }, { entryIndex: 2, uriIndexes: [0] }];
  const run = excludedUrls => summarizeJoin(prepareAutomaticJoin(vault, findDuplicates(vault)[0], 0,
    selected, new Set(), { action: "remove", excludedUrls }));
  const result = run();
  assert.equal(result.removed, 2);
  assert.equal(result.urlCount, 1);
  const existing = "2 identical URL records already on kept login";
  assert.deepEqual(result.sources[0].reused, ["2 identical URL records combined into 1", existing]);
  assert.equal(result.sources[1].reused, undefined);
  assert.doesNotMatch(JSON.stringify(result), /https:|nested/);
  assert.deepEqual(run(new Set([getUrlKey(added)])).sources[0].reused, [existing]);
  first.login.uris[3].extra = { nested: [2, 1] };
  const conflict = run();
  assert.equal(conflict.removed, 0);
  assert.deepEqual(conflict.sources[0].reused, [existing]);
});
