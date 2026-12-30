import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { runCryptoInWorker } from "../electron/cryptoWorker.ts";
import { DEMO_PASSWORD, isDecryptedVault } from "../src/lib/openInBitwarden.ts";
import { prepareAutomaticJoin } from "../src/lib/vault/applyJoin.ts";
import { countLogins } from "../src/lib/vault/compareLogins.ts";
import { findDuplicates, isActiveLogin } from "../src/lib/vault/findDuplicates.ts";
import { getUrls } from "../src/lib/vault/joinDuplicates.ts";
import { countVaultItems } from "../src/lib/vault/vaultState.ts";

async function decrypt(json) {
  const opened = await runCryptoInWorker({ mode: "decrypt", json, password: DEMO_PASSWORD });
  assert.ok(opened.ok);
  const vault = JSON.parse(opened.value);
  assert.ok(isDecryptedVault(vault));
  return vault;
}

async function assertRoundTrip(updated) {
  const exported = await runCryptoInWorker({ mode: "encrypt", json: JSON.stringify(updated), password: DEMO_PASSWORD });
  assert.ok(exported.ok);
  assert.ok(isDeepStrictEqual(await decrypt(exported.value), updated));
}

const vault = await decrypt(readFileSync(new URL("../src/lib/vault/demo-edge-cases.json", import.meta.url), "utf8"));
const groups = findDuplicates(vault, "balanced");
function preview(group, options) {
  const [main, ...others] = group.entries;
  const selected = others.map(({ index, item }) => ({
    entryIndex: index, uriIndexes: getUrls(item).map(url => url.index),
  }));
  return prepareAutomaticJoin(vault, group, { mainIndex: main.index, selections: selected, ...options });
}

test("120-entry demo scans and previews every group while excluding archived, trashed and non-login items", () => {
  assert.deepEqual(countVaultItems(vault), { total: 120, active: 114, archived: 3, trashed: 3 });
  assert.equal(vault.items.filter(isActiveLogin).length, 110);
  for (const [mode, count, related] of [["strict", 31, 76], ["balanced", 34, 82], ["broad", 35, 88]]) {
    const matches = findDuplicates(vault, mode);
    assert.equal(matches.length, count);
    assert.deepEqual(countLogins(matches), { related, protectedCount: 16 });
    for (const group of matches) {
      assert.ok(group.entries.every(entry => isActiveLogin(entry.item)));
      const result = preview(group);
      assert.equal(result.newVault.items.length, 120);
      assert.ok(result.archived.every(source => !source.totp && !source.passkeys));
    }
  }
});

test("Atlas adds a URL and archives one safe copy", () => {
  const atlas = preview(groups.find(group => group.entries[0].displayName === "Atlas main"));
  assert.equal(atlas.addedUrls.length, 1);
  assert.equal(atlas.archived.length, 1);
  assert.equal(countVaultItems(atlas.newVault).archived, 4);
});

test("Indigo exports unnamed fields by default without overwriting either plan", async () => {
  const group = groups.find(group => group.entries[0].displayName === "Indigo main");
  const [main, matching, source, unnamed, linked] = group.entries;
  const original = structuredClone(source.item);
  const kept = structuredClone(main.item.fields);
  const { newVault, archived, archiveChoices } = preview(group);
  assert.equal(archived.length, 0);
  assert.deepEqual([...archiveChoices.keys()].map(row => row.entry.index), [matching.index, source.index, unnamed.index, linked.index]);
  assert.ok(isDeepStrictEqual(newVault.items[main.index].fields, [
    ...kept, matching.item.fields[1], { ...original.fields[0], name: "PLAN (2)" }, ...unnamed.item.fields, ...linked.item.fields,
  ]));
  assert.equal(newVault.items[unnamed.index], unnamed.item);
  assert.ok(isDeepStrictEqual(newVault.items[source.index], original));
  assert.ok(isDeepStrictEqual(main.item.fields, kept));
  await assertRoundTrip(newVault);
});

test("Beacon shares key backups, requires independent approvals and survives an encrypted round trip", async () => {
  const group = groups.find(group => group.entries[0].displayName === "Beacon main");
  const [main, phone, laptop] = group.entries;
  const pending = preview(group);
  assert.ok(pending.newVault === vault);
  assert.deepEqual(pending.plan.sources.map(source => source.totp), ["identical", "conflict"]);
  assert.deepEqual(pending.passkeys.map(key => key.number), [1, 1, 2]);
  const choices = {
    totp: { sourceIndex: phone.index },
    backupSources: new Map([[laptop.index, "extra"]]),
    passkeys: new Map(pending.passkeys.map(({ id }, i) => [id, { action: "backup", id: "device-" + i }])),
  };
  const backedUp = preview(group, choices);
  assert.equal(backedUp.passkeys[1].reusedBackup, "shared");
  assert.equal(backedUp.archiveChoices.size, 2);
  assert.equal(backedUp.archived.length, 0);
  const approved = preview(group, { ...choices, archiveApprovals: new Set([phone.index]) });
  assert.equal(approved.archived.length, 1);
  const updated = approved.newVault;
  assert.ok(updated.items[phone.index].archivedDate && !phone.item.archivedDate);
  assert.ok(updated.items[laptop.index] === laptop.item);
  assert.ok(updated.items[main.index].notes === phone.item.notes);
  assert.equal(updated.items[main.index].fields.filter(field => field.type === 1).length, 4);
  await assertRoundTrip(updated);
});
