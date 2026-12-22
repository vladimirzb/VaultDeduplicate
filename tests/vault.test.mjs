import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import ts from "typescript";
import { runCryptoInWorker } from "../electron/cryptoWorker.ts";

const sourceRoot = new URL("../src/", import.meta.url);

// Use Node's TypeScript support for the app modules with the same aliases as Vite.
registerHooks({
  resolve(specifier, context, next) {
    const candidate = specifier.startsWith("@/")
      ? new URL(specifier.slice(2), sourceRoot)
      : specifier.startsWith(".") && context.parentURL?.startsWith(sourceRoot.href)
        ? new URL(specifier, context.parentURL)
        : null;

    if (candidate && !existsSync(candidate)) {
      for (const extension of [".ts", ".tsx"]) {
        const file = new URL(candidate.href + extension);
        if (existsSync(file)) return next(file.href, context);
      }
    }
    return next(candidate?.href ?? specifier, context);
  },

  load(url, context, next) {
    if (url.startsWith(sourceRoot.href) && url.endsWith(".tsx")) {
      const result = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
        fileName: url,
      });
      return { format: "module", source: result.outputText, shortCircuit: true };
    }
    return next(url, context);
  },
});

const { findDuplicates, scanInput, scanDuplicates, duplicateGroups } = await import("../src/lib/vault/findDuplicates.ts");
const { comparisonRows, countLogins } = await import("../src/lib/vault/compareLogins.ts");
const { generateJoinPlan, getUrlKey, prepareManualReview, getRecentItems, getRevision } = await import("../src/lib/vault/joinDuplicates.ts");
const { prepareAutomaticJoin } = await import("../src/lib/vault/applyJoin.ts");
const { DEMO_PASSWORD, isDecryptedVault, readEncryptedBitwardenExport, MAX_IMPORT_BYTES } =
  await import("../src/lib/openInBitwarden.ts");
const { hasUnexportedVaultChanges, recordVaultExport } =
  await import("../src/context/jsonImportedContext.tsx");

// Decrypt the bundled sample once and give each test a fresh copy.
const demoFile = new File([readFileSync(new URL("lib/vault/demo.json", sourceRoot))], "demo.json");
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

test("the demo requires its password and opens with the expected sample items", async () => {
  const wrong = await runCryptoInWorker({ mode: "decrypt", json: demoJson, password: "wrong" });
  assert.equal(wrong.ok, false);
  const vault = createDemoVault();
  assert.equal(vault.items.length, 5);
  assert.equal(vault.items[4].type, 2);
  assert.equal(findDuplicates(vault).length, 1);
});

test("rejects large files before reading and validates the encrypted envelope", async () => {
  let wasRead = false;
  await assert.rejects(
    readEncryptedBitwardenExport({
      size: MAX_IMPORT_BYTES + 1,
      text: async () => {
        wasRead = true;
        return "";
      },
    }),
    /32 MiB/
  );
  assert.equal(wasRead, false);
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
  assert.deepEqual(createDemoVault(), vault);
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

test("joining both demo TOTP logins copies at most one key and protects the other login", () => {
  const vault = createDemoVault();
  const original = structuredClone(vault);
  const [group] = findDuplicates(vault);
  const first = vault.items[1];
  const second = vault.items[3];
  assert.ok(first.login.totp && second.login.totp && first.login.totp !== second.login.totp);
  const row = comparisonRows(group, true).find(row => row.name === "TOTP");
  assert.deepEqual(row.cells.flat().filter(cell => cell.label !== "—"), [
    { label: "Configured · 1" }, { label: "Configured · 2" },
  ]);
  const selection = [1, 3].map(entryIndex => ({ entryIndex, uriIndexes: [0] }));
  const plan = generateJoinPlan(group, 0, selection);
  const approved = new Set(plan.urlsToAdd.map(getUrlKey));
  assert.equal(prepareManualReview(plan, approved).candidates.length, 0);
  const join = choice => prepareAutomaticJoin(vault, group, 0, selection, approved, choice);
  const unchanged = join();
  assert.equal(unchanged.addedUrls.length, 2);
  assert.equal(unchanged.newVault.items[0].login.totp, undefined);
  assert.deepEqual(unchanged.removed, []);

  for (const sourceIndex of [1, 3]) {
    const copy = join({ sourceIndex, removeSource: false });
    assert.equal(copy.newVault.items[0].login.totp, vault.items[sourceIndex].login.totp);
    assert.deepEqual(copy.removed, []);
    assert.equal(copy.newVault.items[1], first);
    assert.equal(copy.newVault.items[3], second);
  }

  const move = join({ sourceIndex: 1, removeSource: true });
  assert.deepEqual(move.removed.map(source => source.entry.index), [1]);
  assert.equal(move.newVault.items[0].login.totp, first.login.totp);
  assert.ok(move.newVault.items.includes(second));
  assert.deepEqual(join({ sourceIndex: 3, removeSource: true }).removed, []);
  assert.deepEqual(vault, original);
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
  assert.deepEqual(plan.urlsToAdd.map(({ uri, match, requiresReview }) => [uri, match, requiresReview]), [
    ["https://account.example.com", 0, false],
    ["https://example.net", 0, true],
    ["https://example.org/account", 3, true],
  ]);

  const verifiedOne = new Set([getUrlKey(plan.urlsToAdd[2])]);
  const partial = prepareAutomaticJoin(vault, group, 0, selection, verifiedOne);
  assert.deepEqual(partial.addedUrls.map(({ uri }) => uri), [
    "https://account.example.com", "https://example.org/account",
  ]);
  assert.deepEqual(partial.removed.map(({ entry }) => entry.index), [1]);
  assert.deepEqual(partial.retained.map(({ source }) => source.entry.index), [2]);
  assert.equal(partial.newVault.items[0].login.uris.at(-1).match, 3);

  const allVerified = new Set(plan.urlsToAdd.map(getUrlKey));
  const complete = prepareAutomaticJoin(vault, group, 0, selection, allVerified);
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
  assert.deepEqual(group.matches.map(({ entryA, entryB }) => [entryA.index, entryB.index]).sort(), [[0, 1], [1, 2]]);

  const [proposal] = generateJoinPlan(group, 0, [{ entryIndex: 2, uriIndexes: [0] }]).urlsToAdd;
  assert.equal(proposal.uri, "https://through.org");
  assert.equal(proposal.requiresReview, true);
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
  assert.deepEqual(plan.urlsToAdd.map(({ requiresReview }) => requiresReview), [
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

    const result = prepareAutomaticJoin(vault, group, 0, selection, new Set([getUrlKey(proposal)]));
    assert.equal(result.addedUrls.length, 1);
    assert.deepEqual(result.removed, []);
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

  const copy = prepareAutomaticJoin(vault, group, 0, selection, new Set(), { sourceIndex: 1, removeSource: false });
  assert.equal(copy.totp.canRemove, true);
  assert.equal(copy.newVault.items[0].login.totp, source.login.totp);
  assert.equal(copy.newVault.items[1], source);
  assert.equal(copy.removed.length, 0);

  const move = prepareAutomaticJoin(vault, group, 0, selection, new Set(), { sourceIndex: 1, removeSource: true });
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

test("TOTP removal approval cannot bypass any other retention check", () => {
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
    const result = prepareAutomaticJoin(vault, group, 0, selection, verified, { sourceIndex: 3, removeSource: true });
    assert.equal(result.newVault.items[0].login.totp, source.login.totp);
    assert.equal(result.totp.canRemove, false, block);
    assert.equal(result.newVault.items[3], source, block);
    assert.equal(result.removed.length, 0);
  }
});

test("only a selected TOTP can transfer and no existing key or access boundary is overwritten", () => {
  const vault = createDemoVault();
  const [main, source] = vault.items;
  source.login.totp = "synthetic-key";
  source.login.uris = structuredClone(main.login.uris);
  const selection = [{ entryIndex: 1, uriIndexes: [] }, { entryIndex: 3, uriIndexes: [] }];
  const join = sourceIndex => prepareAutomaticJoin(vault, findDuplicates(vault)[0], 0, selection,
    new Set(), { sourceIndex, removeSource: true });
  const result = join(1);
  assert.equal(result.newVault.items[0].login.totp, source.login.totp);
  assert.deepEqual(result.removed.map(s => s.entry.index), [1]);
  assert.equal(result.retained[0].source.entry.index, 3);
  assert.throws(() => join(2), /TOTP/);
  main.login.totp = "another-key";
  assert.throws(() => join(1), /TOTP/);
  main.login.totp = source.login.totp;
  assert.equal(prepareAutomaticJoin(vault, findDuplicates(vault)[0], 0, selection).removed.length, 0);
  assert.deepEqual(join(1).removed.map(s => s.entry.index), [1]);
  main.login.totp = null;
  source.organizationId = "different";
  assert.throws(() => join(1), /TOTP/);
  source.organizationId = null;
  source.collectionIds = ["different"];
  assert.throws(() => join(1), /TOTP/);
});

test("conflicting and unsupported match values preserve the source and its metadata", () => {
  const vault = createUrlTestVault();
  const [main, source] = vault.items;
  const uri = main.login.uris[0].uri;
  source.login.uris = [
    { uri, match: 3 },
    { uri: "https://example.com/future", match: 99, future: { preserve: true } },
  ];
  const [group] = findDuplicates(vault);
  const result = prepareAutomaticJoin(vault, group, 0, [{ entryIndex: 1, uriIndexes: [0] }]);
  assert.deepEqual(result.addedUrls, []);
  assert.deepEqual(result.removed, []);
  assert.equal(result.newVault, vault);
  assert.ok(result.retained[0].reasons.includes("Conflicting URL match detection rules"));
  assert.ok(result.retained[0].reasons.includes("Contains unsupported URL records"));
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

test("manual and automatic removal account for additional item, login and URL properties", () => {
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
    const automatic = prepareAutomaticJoin(vault, group, 0, selected);
    assert.equal(manual.candidates.length, Number(location === "matching URL"), location);
    assert.equal(automatic.removed.length, Number(["new URL", "matching URL"].includes(location)), location);
    if (location === "new URL") {
      assert.deepEqual(automatic.newVault.items[0].login.uris.at(-1), record);
    }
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
  assert.equal(prepareAutomaticJoin(vault, group, 0, selected).removed.length, 0);
  source.revisionDate = "2026-06-20T12:00:00.1231+02:00";
  assert.deepEqual([...getRecentItems(group)], [0, 1]);
  assert.equal(prepareAutomaticJoin(vault, group, 0, selected).removed.length, 1);
  source.revisionDate = "invalid";
  assert.equal(getRevision(group.entries[1]), null);
  assert.deepEqual([...getRecentItems(group)], [0]);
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
