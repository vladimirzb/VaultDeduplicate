import assert from "node:assert/strict";
import { test } from "node:test";
import { parseItemDate } from "../src/lib/openInBitwarden.ts";
import { prepareAutomaticJoin } from "../src/lib/vault/applyJoin.ts";
import { comparisonRows } from "../src/lib/vault/compareLogins.ts";
import { findDuplicates, scanDuplicates } from "../src/lib/vault/findDuplicates.ts";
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
    return scanDuplicates([names.map((name, index) => ({ index, uris: ["https://" + name + ".com"] }))]);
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
