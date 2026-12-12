import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import ts from "typescript";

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

const { createDemoVault } = await import("../src/lib/vault/demoVault.ts");
const { findDuplicates } = await import("../src/lib/vault/findDuplicates.ts");
const { comparisonRows, countLogins } = await import("../src/lib/vault/compareLogins.ts");
const { generateJoinPlan, getUrlKey, prepareManualReview } = await import("../src/lib/vault/joinDuplicates.ts");
const { prepareAutomaticJoin } = await import("../src/lib/vault/applyJoin.ts");
const { isDecryptedVault, readEncryptedBitwardenExport, MAX_IMPORT_BYTES } =
  await import("../src/lib/openInBitwarden.ts");
const { hasUnexportedVaultChanges, recordVaultExport } =
  await import("../src/context/jsonImportedContext.tsx");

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
  assert.deepEqual(countLogins(groups), { related: 4, protectedCount: 1 });
  assert.deepEqual(countLogins([]), { related: 0, protectedCount: 0 });
  const selection = [1, 3].map(entryIndex => ({ entryIndex, uriIndexes: [0] }));
  const preview = prepareAutomaticJoin(vault, groups[0], 0, selection);
  assert.equal(preview.addedUrls.length, 1);
  const approved = new Set(preview.omittedUrls.map(({ url }) => getUrlKey(url)));
  const result = prepareAutomaticJoin(vault, groups[0], 0, selection, approved);
  assert.equal(result.addedUrls.length, 2);
  assert.equal(result.newVault.items.length, 4);
  assert.deepEqual(result.removed.map(source => source.entry.index), [1]);
  assert.deepEqual(result.retained.map(({ source }) => source.entry.index), [3]);
});

test("filters on actual login values while keeping secrets out of visible comparison labels", () => {
  const vault = createDemoVault();
  const [initial] = findDuplicates(vault);
  assert.deepEqual(comparisonRows(initial, true).map(row => row.name), ["Websites", "TOTP", "Last modified"]);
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
  const vault = createDemoVault();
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
  const entries = createDemoVault().items.slice(0, 3);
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
  const vault = createDemoVault();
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

test("conflicting and unsupported match values preserve the source and its metadata", () => {
  const vault = createDemoVault();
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
