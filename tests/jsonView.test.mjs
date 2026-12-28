import assert from "node:assert/strict";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { buildJsonView } from "../src/lib/vault/jsonView.ts";
import { indexOriginalItems, workingCopy } from "../src/lib/vault/vaultState.ts";

function compare(original, saved) {
  return buildJsonView(original, saved, indexOriginalItems(original).displayNames);
}

function checkDocument(rows, side, vault) {
  const lines = rows.map(row => row[side]).filter(Boolean);
  assert.ok(lines.every((line, index) => line.number === index + 1));
  assert.ok(lines.map(line => line.text).join("\n") === JSON.stringify(vault, null, 2));
}

test("removing an identical login marks only its original rows, even after consecutive joins", () => {
  const original = { items: Array.from({ length: 3 }, () => ({ type: 1, name: "Same" })) };
  const first = workingCopy(original, original.items, new Set([0]));
  const second = workingCopy(first, first.items, new Set([1]));
  for (const [vault, expected] of [[first, [1]], [second, [1, 3]]]) {
    const view = compare(original, vault);
    assert.deepEqual(view.changes.removed, expected.map(i => ({ name: "Same · Item " + i })));
    const rows = view.page(false, 0, view.length);
    const names = rows.filter(row => row.original?.nameState);
    const removed = names.flatMap((row, i) => row.original.type === "removed" ? [i + 1] : []);
    assert.deepEqual(removed, expected);
    assert.ok(names.every(row => (row.original.nameState === "removed") === !row.modified));
    checkDocument(rows, "original", original);
    checkDocument(rows, "modified", vault);
  }
});

test("archive status is separate from a login name that looks like an archive label", () => {
  const original = { items: [{ type: 1, name: "Alpha · Archived" }, { type: 1, name: "Alpha" }] };
  const saved = workingCopy(original, [
    { ...original.items[0], notes: "Synthetic" },
    { ...original.items[1], archivedDate: "2026-01-01T00:00:00Z" },
  ], new Set());
  assert.deepEqual(compare(original, saved).changes.modified, [
    { name: "Alpha · Archived", archived: false },
    { name: "Alpha", archived: true },
  ]);
});

test("the JSON pages reconstruct both documents and hide nested names and changed values", () => {
  const original = {
    folders: [{ name: "private" }],
    items: Array.from({ length: 240 }, (_, i) => ({
      type: 1, name: "Entry " + i, login: { password: "private" },
      fields: [{ name: "private", type: 0, value: "private" }],
    })),
    extra: { name: "private", flags: [false, true, 1, null] },
  };
  const items = original.items.slice();
  items[120] = { ...items[120], login: { password: "private-new" }, archivedDate: "2025-01-01T00:00:00Z" };
  const saved = workingCopy(original, items, new Set([30]));
  const comparison = compare(original, saved);
  for (const view of [comparison, buildJsonView(null, saved, [])]) {
    const rows = [];
    for (let i = 0; i < view.length; i += 200) rows.push(...view.page(false, i, 200));
    checkDocument(rows, "modified", saved);
    for (const row of rows) {
      for (const line of [row.original, row.modified]) {
        if (!line) continue;
        assert.ok(!(line.masked ?? line.text).includes("private"));
        if (line.nameState) assert.ok(line.text.includes("Entry ") && line.masked === undefined);
      }
    }
    if (view !== comparison) continue;
    assert.ok(view.added > 0 && view.removed > 0);
    checkDocument(rows, "original", original);
    assert.deepEqual(view.changes.modified, [{ name: "Entry 120", archived: true }]);
    const changes = view.page(true, 0, view.visibleLength);
    assert.ok(changes.length < 100 && changes.length === view.visibleLength);
    assert.ok(changes.some(row => row?.modified?.nameState === "modified"));
    assert.ok(changes.some(row => row?.modified?.type === "added" && row.modified.text.includes("private-new")));
    assert.ok(changes.some(row => !row));
    assert.ok(isDeepStrictEqual(changes.slice(10, 24), view.page(true, 10, 14)));
  }
});
