import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareAutomaticJoin, withdrawArchiveApproval } from "../src/lib/vault/applyJoin.ts";
import { findDuplicates } from "../src/lib/vault/findDuplicates.ts";
import { summarizeJoin } from "../src/lib/vault/joinSummary.ts";

const field = (name, value = "sample") => ({ name, value, type: 1 });

function planner(...items) {
  const vault = { items: items.map((item, i) => ({
    type: 1, name: `Login ${i}`, revisionDate: "2025-01-01T00:00:00Z",
    login: { username: "demo", password: "synthetic", uris: [{ uri: "https://example.com", match: 0 }] },
    ...item,
  })) };
  const [group] = findDuplicates(vault);
  return (order, actions = [], approvals = []) => prepareAutomaticJoin(vault, group, 0,
    order.map(entryIndex => ({ entryIndex, uriIndexes: [0] })), new Set(),
    { fieldActions: new Map(actions), archiveApprovals: new Set(approvals) });
}

test("field comparisons follow the copy plan without revealing field names or values", () => {
  const existing = field("Existing");
  const extra = field("New");
  const join = planner({ fields: [existing] }, { fields: [extra, { ...existing }, { ...extra }] });
  for (const action of ["archive", "copy", "skip"]) {
    const result = join([1], [[1, action]]);
    const choice = result.customFields.get(result.plan.sources[0]);
    assert.equal(choice.blocked, undefined);
    assert.deepEqual(choice.comparisons, [{ status: "new" }, { status: "matches" }, { status: "matches" }]);
    assert.equal(result.newVault.items[0].fields.length, action === "copy" ? 2 : 1);
  }
});

test("one conflict blocks all fields and identifies only real kept counterparts", () => {
  const join = planner({ fields: [field("Existing"), field("Region")] }, { fields: [field("Office")] },
    { fields: [field(" region "), field("Office", "different"), field("New"), field("Existing")] });
  const result = join([1, 2], [[1, "copy"]]);
  const choice = result.customFields.get(result.plan.sources[1]);
  assert.match(choice.blocked, /same name/);
  assert.deepEqual(choice.comparisons, [
    { status: "conflict", keptIndex: 1 }, { status: "conflict" }, { status: "new" }, { status: "matches" },
  ]);
  assert.equal(result.newVault.items[0].fields.length, 3);
  assert.equal(result.archiveChoices.has(result.plan.sources[1]), false);
});

test("blocked sources and invalid fields never offer a copy", () => {
  const join = planner({}, { fields: [field("Extra")], reprompt: 1 },
    { fields: [field(""), field("Too long", "x".repeat(3601))] });
  const result = join([1, 2], [[1, "copy"], [2, "copy"]]);
  for (const source of result.plan.sources) {
    const choice = result.customFields.get(source);
    assert.ok(choice.blocked);
    assert.deepEqual(choice.comparisons, source.entry.item.fields.map(() => ({ status: "unavailable" })));
  }
  assert.equal(result.newVault, result.expectedVault);
});

test("leaving fields on the source prevents archive even when another login copies them", () => {
  const join = planner({}, { fields: [field("Shared")] }, { fields: [field("Shared")] });
  const skip = [[1, "skip"]];
  for (const order of [[1, 2], [2, 1]]) {
    const result = join(order, skip, [2]);
    assert.deepEqual([...result.archiveChoices.keys()].map(s => s.entry.index), [2]);
    assert.equal(result.newVault.items[1].archivedDate, undefined);
    assert.equal(result.newVault.items[0].fields.length, 1);
    assert.throws(() => join(order, skip, [2, 1]), /archive approval/i);
  }
});

test("a full note blocks only the next archive and preserves approved field copies", () => {
  const join = planner({ notes: "m".repeat(3000) },
    { notes: "a".repeat(2400), fields: [field("A")] }, { notes: "b".repeat(2400), fields: [field("B")] });
  const copy = [[1, "copy"], [2, "copy"]];
  for (const order of [[1, 2], [2, 1]]) {
    for (const approved of order) {
      const result = join(order, copy, [approved]);
      assert.deepEqual([...result.archiveChoices.keys()].map(s => s.entry.index), [approved]);
      assert.equal(result.newVault.items[0].fields.length, 2);
      assert.equal(result.newVault.items[0].notes.length, 5402);
      assert.match(result.retained[0].reasons.join(" "), /too long/);
      const active = summarizeJoin(result).sources.find(source => source.outcome === "active");
      assert.deepEqual(active.transfers.map(t => t.kind), ["fields"]);
    }
    assert.throws(() => join(order, copy, order), /archive approval/i);
  }
  const oversized = planner({ notes: "m" }, { notes: "a".repeat(7200), fields: [field("A")] });
  const blocked = oversized([1], [[1, "copy"]]);
  assert.equal(blocked.archiveChoices.size, 0);
  assert.ok(blocked.newVault === blocked.expectedVault);
});

test("a later approval reuses a whole paragraph from an already approved login", () => {
  const paragraph = "x".repeat(3600);
  const longer = paragraph + "\n\nMore";
  const join = planner({}, { notes: paragraph }, { notes: longer });
  const preview = join([1, 2], [], [2]);
  assert.equal(preview.archiveChoices.get(preview.plan.sources[0]).notes, false);
  const result = join([1, 2], [], [2, 1]);
  assert.equal(result.archived.length, 2);
  assert.ok(result.newVault.items[0].notes === longer);
  assert.equal(result.archiveChoices.get(result.plan.sources[0]).notes, false);
  assert.equal(join([1, 2], [], [1]).archiveChoices.size, 1);
});

test("unchecking overlapping notes clears dependent approvals and keeps unrelated choices", () => {
  const paragraphs = ["x", "y", "z"].map(c => c.repeat(2000));
  const join = planner({}, { notes: paragraphs.join("\n\n") },
    { notes: paragraphs.slice(0, 2).join("\n\n") }, { notes: paragraphs.slice(1).join("\n\n") },
    { notes: "Independent" });
  const order = [1, 2, 3, 4];
  const approvals = new Set(order);
  const result = join(order, [], approvals);
  const remaining = withdrawArchiveApproval(result, approvals, 1);
  assert.deepEqual([...remaining], [4]);
  const preview = join(order, [], remaining);
  assert.deepEqual(preview.archived.map(source => source.entry.index), [4]);
  assert.equal(preview.newVault.items[0].notes, "Independent");
  assert.equal(preview.archiveChoices.size, 4);
});

test("unchecking the original field supplier cannot authorize a replacement copy", () => {
  const shared = { fields: [field("Same")] };
  const join = planner({}, shared, shared, { fields: [field("Separate")] });
  const order = [1, 2, 3];
  const approvals = new Set([2, 3, 1]);
  const result = join(order, [], approvals);
  assert.equal(result.archiveChoices.get(result.plan.sources[0]).fields, 0);
  const remaining = withdrawArchiveApproval(result, approvals, 2);
  assert.deepEqual([...remaining], [3]);
  assert.deepEqual(join(order, [], remaining).newVault.items[0].fields.map(f => f.name), ["Separate"]);
  const copy = [[2, "copy"]];
  const explicit = join(order, copy, approvals);
  assert.deepEqual([...withdrawArchiveApproval(explicit, approvals, 2)], [3, 1]);
});

test("conflicting kept fields block only sources using the ambiguous name in either order", () => {
  const first = field("Pin", "first");
  const second = field("PIN", "second");
  for (const fields of [[first, second], [second, first]]) {
    const join = planner({ fields }, { fields: [second, field("Extra")] }, { fields: [field("Other")] });
    const result = join([1, 2], [[1, "copy"]], [2]);
    assert.match(result.customFields.get(result.plan.sources[0]).blocked, /same name/);
    assert.deepEqual([...result.archiveChoices.keys()].map(s => s.entry.index), [2]);
    assert.deepEqual(result.newVault.items[0].fields.map(f => f.name), [...fields.map(f => f.name), "Other"]);
  }
});
