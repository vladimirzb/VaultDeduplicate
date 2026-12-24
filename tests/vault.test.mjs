import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runCryptoInWorker } from "../electron/cryptoWorker.ts";
import {
  DEMO_PASSWORD, isDecryptedVault, readEncryptedBitwardenExport,
} from "../src/lib/openInBitwarden.ts";
import { findDuplicates, scanInput, scanDuplicates, duplicateGroups } from "../src/lib/vault/findDuplicates.ts";
import { comparisonRows, countLogins } from "../src/lib/vault/compareLogins.ts";
import {
  generateJoinPlan, getUrlKey, prepareManualReview, getRecentItems, getRevision, requiresReview,
} from "../src/lib/vault/joinDuplicates.ts";
import { prepareAutomaticJoin } from "../src/lib/vault/applyJoin.ts";
import { countVaultItems, describeItemChange, hasUnexportedVaultChanges, indexOriginalItems, recordVaultExport } from "../src/lib/vault/vaultState.ts";
import { importLimitWarnings } from "../src/lib/vault/importLimits.ts";

// Decrypt the bundled sample once and give each test a fresh copy.
const demoFile = new File([readFileSync(new URL("../src/lib/vault/demo.json", import.meta.url))], "demo.json");
const demoJson = JSON.stringify(await readEncryptedBitwardenExport(demoFile));
const demo = await runCryptoInWorker({ mode: "decrypt", json: demoJson, password: DEMO_PASSWORD });
assert.equal(demo.ok, true, "The prefilled password must unlock the demo");
const createDemoVault = () => JSON.parse(demo.value);

// Test URL safeguards independently of the demo's TOTP protections.
function createUrlTestVault() {
  const vault = createDemoVault();
  for (const item of vault.items) delete item.login?.totp;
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
  assert.equal(findDuplicates(vault).length, 1);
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
  vault.items[3].login.fido2Credentials = [{ credentialId: "synthetic" }];
  const groups = findDuplicates(vault);
  assert.deepEqual(countLogins(groups), { related: 4, protectedCount: 2 });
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
    selection, new Set(), { totp: choice, backupSources: new Map(ids.map(id => [id, String(id)])) });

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
  assert.equal(join(both.newVault, []).totpBackups.length, 0);
  second.login.totp = first.login.totp;
  assert.equal(join(vault, []).totpBackups.length, 1);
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
  const [initial] = findDuplicates(vault);
  assert.deepEqual(comparisonRows(initial, true).map(row => row.name), ["Websites", "TOTP", "Additional data", "Last modified"]);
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

test("manual review excludes unverified URLs and protects their sources until every URL is verified", () => {
  const [group] = findDuplicates(createDemoVault());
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

test("archive preserves complete sources by default, keep leaves them active and only remove omits them", () => {
  const vault = createUrlTestVault();
  const [main, source, previous, trashed, note] = vault.items;
  previous.archivedDate = "2026-01-01T00:00:00Z";
  trashed.deletedDate = "2026-02-01T00:00:00Z";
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
    assert.equal(automatic.newVault, vault);
    assert.equal(manual.urls.length + manual.candidates.length, 0);
    for (const skipped of [manual.skipped, automatic.omittedUrls]) {
      assert.match(skipped[0].reason, /HTTP authentication/);
    }
  }
  source.login.httpAuthenticationEnabled = true;
  checkArchiveAndRemoval(vault, findDuplicates(vault)[0], selected, [1]);
});

test("missing or duplicate IDs elsewhere in the export prevent manual removal advice", () => {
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
  }
});

test("scope review is per URL and keeps each match rule and the original vault", () => {
  const vault = createUrlTestVault();
  const original = structuredClone(vault);
  const [group] = findDuplicates(vault);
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

test("transitive grouping does not establish scope at an indirectly matched URL", () => {
  const entries = createUrlTestVault().items.slice(0, 3);
  const urls = ["https://example.com", "https://example-through.net", "https://through.org"];
  entries.forEach((item, index) => {
    item.login.uris = [{ uri: urls[index], match: 0 }];
  });

  const vault = { items: entries };
  const [group] = findDuplicates(vault);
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

test("verifying a protected source's URL cannot authorize removing the item", () => {
  for (const reason of ["Contains TOTP", "Contains passkeys"]) {
    const vault = createDemoVault();
    if (reason === "Contains passkeys") {
      vault.items[3].login.totp = null;
      vault.items[3].login.fido2Credentials = [{ credentialId: "synthetic-credential" }];
    }
    const [group] = findDuplicates(vault);
    const selection = [{ entryIndex: 3, uriIndexes: [0] }];
    const [proposal] = generateJoinPlan(group, 0, selection).urlsToAdd;

    const verified = new Set([getUrlKey(proposal)]);
    const result = checkArchiveAndRemoval(vault, group, selection, [], verified);
    assert.equal(result.addedUrls.length, 1);
    assert.ok(result.retained[0].reasons.includes(reason));
    assert.deepEqual(result.newVault.items[3], vault.items[3]);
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
    if (block === "passkey") source.login.fido2Credentials = [{ credentialId: "synthetic" }];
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
    assert.equal(skipped.length, 1);
    assert.equal(skipped[0].url.uri, uri);
    assert.equal(skipped[0].reason, "Conflicting URL match detection rules");
  }
  assert.equal(result.newVault.items[1], source);
  assert.ok(result.retained[0].reasons.includes("Conflicting URL match detection rules"));
  assert.ok(result.retained[0].reasons.includes("Contains unsupported URL records"));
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
  const state = { original, current: second, history: [original, first], lastExportedVault: null, isDemo: true };

  assert.equal(hasUnexportedVaultChanges(state), true);
  const savedFirst = recordVaultExport(state, original, first);
  assert.equal(savedFirst.lastExportedVault, first);
  assert.equal(hasUnexportedVaultChanges(savedFirst), true);
  assert.equal(hasUnexportedVaultChanges({ ...savedFirst, current: first }), false);
  assert.equal(hasUnexportedVaultChanges(recordVaultExport(state, original, second)), false);
  assert.equal(recordVaultExport(state, createDemoVault(), first), state);
  assert.equal(hasUnexportedVaultChanges({ ...state, current: original }), false);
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
  const groups = findDuplicates({ items });
  assert.deepEqual(groups.map(group => group.entries.map(entry => entry.index)), [[0, 1, 2], [3, 5], [8, 9]]);
  assert.deepEqual(groups[0].matches.map(match => match.domain.type), ["same-domain", "similar-domain"]);
});
