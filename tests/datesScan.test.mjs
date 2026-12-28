import assert from "node:assert/strict";
import { test } from "node:test";
import { parseItemDate } from "../src/lib/openInBitwarden.ts";
import { prepareAutomaticJoin } from "../src/lib/vault/applyJoin.ts";
import { comparisonRows } from "../src/lib/vault/compareLogins.ts";
import { findDuplicates, scanDuplicates, scanInput } from "../src/lib/vault/findDuplicates.ts";
import { itemDetails } from "../src/lib/vault/itemDetails.ts";
import { formatItemDate, generateJoinPlan, prepareManualReview } from "../src/lib/vault/joinDuplicates.ts";

test("unknown modification times keep the source active in both join modes", () => {
  const selected = [{ entryIndex: 1, uriIndexes: [0] }];
  for (const date of ["2025-02-28", "2025-02-28T23:00:00", "2025-02-30T00:00:00Z"]) {
    const items = ["2025-03-01T00:00:00Z", date].map((revisionDate, i) => ({
      id: `00000000-0000-4000-8000-00000000000${i}`, name: "Test", type: 1, revisionDate,
      login: { username: "demo", password: "test", uris: [{ uri: "https://example.com", match: 0 }] },
    }));
    const vault = { items };
    const [group] = findDuplicates(vault);
    const manual = prepareManualReview(generateJoinPlan(group, 0, selected), new Set());
    assert.deepEqual(manual.retained[0].reasons, ["Cannot compare modification dates"]);
    for (const action of ["archive", "remove"]) {
      const join = prepareAutomaticJoin(vault, group, 0, selected, new Set(), { action });
      assert.equal(join.newVault, vault);
    }
    const modified = itemDetails(items[1]).find(row => row.name === "Last modified");
    assert.equal(modified.values[0].label, "Unknown");
    const comparison = comparisonRows(group, true).find(row => row.name === "Last modified");
    assert.equal(comparison.cells[1][0].label, "Unknown");
  }
});

test("archive ordering and display keep 100-nanosecond differences across offsets", () => {
  const first = parseItemDate("2024-02-29T23:00:00.0000001-01:00");
  const second = parseItemDate("2024-03-01T00:00:00.0000002Z");
  assert.equal(first, parseItemDate("2024-03-01T00:00:00.000000100Z"));
  assert.ok(first < second);
  assert.notEqual(formatItemDate(first), formatItemDate(second));
});

test("fuzzy matches need five characters and 35% of the shorter name in either order", () => {
  function scan(...names) {
    return scanDuplicates([names.map((name, index) => ({ index, uris: ["https://" + name + ".com"] }))], "broad");
  }
  const long = "cloud-" + "a".repeat(20);
  assert.deepEqual(scan(long, "cloud-" + "b".repeat(20)), []);
  assert.deepEqual(scan(long, "cloud" + "b".repeat(10)), []);
  for (const names of [[long, "cloud"], ["cloud", long]]) {
    const [group] = scan(...names);
    assert.deepEqual(group.matches, [{ a: 0, b: 1, domain: { type: "similar-domain", commonText: "cloud" } }]);
  }
  const [exactThreshold] = scan(long, "cloud-a" + "b".repeat(13));
  assert.equal(exactThreshold.matches[0].domain.commonText, "cloud-a");
});

test("detection modes rebuild connections and explain only the matched host, base domain or shared text", () => {
  const items = [
    "https://www.vaultalpha.com:8443/private", "http://WWW.VAULTALPHA.COM./?query=secret",
    "vaultalpha.com", "app.vaultbeta.net", "vaultbeta.net",
  ].map(uri => ({ type: 1, name: "Synthetic", login: { username: "demo", uris: [{ uri }] } }));
  const buckets = scanInput({ items });
  assert.deepEqual(scanDuplicates(buckets, "strict"), [{
    indexes: [0, 1], sharesDomain: true,
    matches: [{ a: 0, b: 1, domain: { type: "same-domain", site: "www.vaultalpha.com" } }],
  }]);
  const balanced = scanDuplicates(buckets, "balanced");
  assert.deepEqual(scanDuplicates(buckets), balanced);
  assert.deepEqual(balanced.map(g => g.indexes), [[0, 1, 2], [3, 4]]);
  assert.ok(balanced.every(g => g.sharesDomain));
  assert.deepEqual(balanced.flatMap(g => g.matches.map(m => m.domain.site)),
    ["vaultalpha.com", "vaultalpha.com", "vaultbeta.net"]);
  const [broad] = scanDuplicates(buckets, "broad");
  assert.deepEqual(broad.indexes, [0, 1, 2, 3, 4]);
  assert.equal(broad.sharesDomain, false);
  assert.deepEqual(broad.matches.at(-1).domain, { type: "similar-domain", commonText: "vault" });
});

test("nonliteral or unknown URL rules cannot link logins but stay on the item for join review", () => {
  const records = [4, 5, -1, 9].map(match => ({ uri: "https://example.com", match }));
  const vault = { items: ["A", "B"].map(name => ({
    type: 1, name, login: { username: "demo", uris: [...records] },
  })) };
  assert.deepEqual(scanInput(vault), []);
  for (const item of vault.items) item.login.uris.push({ uri: "https://other.net", match: 3 });
  for (const mode of ["strict", "balanced", "broad"]) {
    const [group] = findDuplicates(vault, mode);
    assert.equal(group.matches[0].domain.site, "other.net");
    assert.deepEqual(group.entries[1].item.login.uris.slice(0, 4), records);
  }
});

test("all modes respect private suffixes and exclude embedded credentials, IPs and app-only addresses", () => {
  const buckets = [[
    "team.github.io", "help.team.github.io", "other.github.io", "https://user@team.github.io",
    "192.0.2.1", "192.0.2.1", "androidapp://team.github.io", "androidapp://team.github.io",
  ].map((uri, index) => ({ index, uris: [uri] }))];
  assert.deepEqual(scanDuplicates(buckets, "strict"), []);
  for (const mode of ["balanced", "broad"]) {
    const groups = scanDuplicates(buckets, mode);
    assert.deepEqual(groups.map(group => group.indexes), [[0, 1]]);
    assert.equal(groups[0].matches[0].domain.site, "team.github.io");
  }
});
