import assert from "node:assert/strict";
import { test } from "node:test";
import { getFieldKey, prepareAutomaticJoin, withdrawArchiveApproval } from "../src/lib/vault/applyJoin.ts";
import { comparisonRows } from "../src/lib/vault/compareLogins.ts";
import { findDuplicates } from "../src/lib/vault/findDuplicates.ts";
import { customFieldRows, customFieldValues } from "../src/lib/vault/itemDetails.ts";
import { summarizeJoin } from "../src/lib/vault/joinSummary.ts";

const field = (name, value = "sample") => ({ name, value, type: 1 });

function testVault(...items) {
  return { items: items.map((item, i) => ({
    type: 1, name: `Login ${i}`, revisionDate: "2025-01-01T00:00:00Z",
    login: { username: "demo", password: "synthetic", uris: [{ uri: "https://example.com", match: 0 }] },
    ...item,
  })) };
}

function planner(...items) {
  const vault = testVault(...items);
  const [group] = findDuplicates(vault);
  return (order, excluded = [], approvals = []) => prepareAutomaticJoin(vault, group, {
    mainIndex: 0, selections: order.map(entryIndex => ({ entryIndex, uriIndexes: [0] })),
    excludedFields: new Set(excluded), archiveApprovals: new Set(approvals),
  });
}

test("field summaries distinguish selected, shared, renamed and skipped field numbers", () => {
  const shared = field("Private");
  const join = planner({ fields: [field("Conflict")] },
    { fields: [shared, field("Conflict", "new"), field("Secret")] }, { fields: [shared] });
  const summary = summarizeJoin(join([1, 2], [getFieldKey(1, 2)], [2]));
  assert.deepEqual(summary.sources[0].fieldActions, ["new", "rename", "skipped"]);
  assert.deepEqual(summary.sources[1].fieldActions, ["shared"]);
  assert.deepEqual(summary.sources[1].reused, ["Shares 1 custom field"]);
  assert.deepEqual(summary.sources[1].transfers, []);
  assert.doesNotMatch(JSON.stringify(summary), /Private|Conflict|Secret|sample/);
  const other = summarizeJoin(join([1, 2], [getFieldKey(1, 1)], [2]));
  assert.deepEqual(other.sources[0].fieldActions, ["new", "skipped", "new"]);
});

test("field comparisons follow the copy plan without revealing field names or values", () => {
  const existing = field("Existing");
  const extra = field("New");
  const join = planner({ fields: [existing] }, { fields: [extra, { ...existing }, { ...extra }] });
  for (const excluded of [[], [getFieldKey(1, 1)]]) {
    const result = join([1], excluded);
    const choice = result.customFields.get(result.plan.sources[0]);
    assert.equal(choice.blocked, undefined);
    assert.deepEqual(choice.comparisons, [{ status: "new" }, { status: "matches" }, { status: "shared" }]);
    assert.equal(choice.skipped, 0);
    assert.deepEqual(result.newVault.items[0].fields, [existing, extra]);
  }
});

test("field property order never blocks removal, but field list order and values still matter", () => {
  const first = { ...field("Code"), metadata: { flag: true, list: [1, 2] } };
  const reordered = { metadata: { list: [1, 2], flag: true }, type: 1, value: first.value, name: first.name };
  const other = field("Office");
  for (const [fields, different] of [
    [[reordered, other], false],
    [[other, first], true],
    [[{ ...first, metadata: { flag: true, list: [2, 1] } }, other], true],
  ]) {
    const vault = testVault({ fields: [first, other] }, { fields });
    const [group] = findDuplicates(vault);
    const result = prepareAutomaticJoin(vault, group, {
      mainIndex: 0, selections: [{ entryIndex: 1, uriIndexes: [0] }], action: "remove",
    });
    assert.equal(comparisonRows(group, true).some(row => row.name === "Custom fields"), different);
    assert.equal(result.removed.length, different ? 0 : 1);
    assert.equal(result.plan.sources[0].warnings.includes("Custom fields differ"), different);
    if (!different) assert.equal(result.newVault.items[0], vault.items[0]);
  }
});

test("an exact match owns its field row even after a same-name conflict", () => {
  const main = { fields: [field("Code")] };
  const source = { fields: [field("Code", "other"), field("Code")] };
  for (const skipped of [false, true]) {
    const result = planner(main, source)([1], skipped ? [getFieldKey(1, 0)] : []);
    const { comparisons } = result.customFields.get(result.plan.sources[0]);
    assert.deepEqual(customFieldRows(main, source, comparisons), [
      { sourceIndex: 0, keptIndex: undefined, status: skipped ? "skipped" : "rename" },
      { sourceIndex: 1, keptIndex: 0, status: "matches" },
    ]);
  }
});

test("linked custom fields reveal the target without exposing it in the masked label", () => {
  const linked = linkedId => ({ type: 3, name: "Account", value: null, linkedId });
  const main = { fields: [linked(100)] };
  const source = { fields: [linked(101)] };
  const current = customFieldValues(main)[0];
  const incoming = customFieldValues(source)[0];
  assert.equal(current.label, incoming.label);
  assert.equal(current.label, "Field 1 · Linked");
  assert.ok(current.id && incoming.id);
  assert.equal(current.detail, "Account · Linked to Username");
  assert.equal(incoming.detail, "Account · Linked to Password");
  assert.equal(customFieldValues({ fields: [linked(999)] })[0].detail, "Account · Linked to ID 999");
  const result = planner(main, source)([1]);
  assert.deepEqual(result.newVault.items[0].fields, [linked(100), { ...linked(101), name: "Account (2)" }]);
  assert.equal(summarizeJoin(result).sources[0].transfers[0].label, "1 custom field · Renamed to avoid conflict");
});

test("custom field columns show each owner once, including reordered matches and shared pending copies", () => {
  const main = { fields: [field("Only on main"), field("Match"), field("Conflict")] };
  const source = { fields: [field("Pending"), field("Conflict", "other"), field("Match"), field("New")] };
  const result = planner(main, { fields: [field("Pending")] }, source)([1, 2]);
  const { comparisons } = result.customFields.get(result.plan.sources[1]);
  assert.deepEqual(customFieldRows(main, source, comparisons), [
    { sourceIndex: 0, keptIndex: undefined, status: "shared" },
    { sourceIndex: 1, keptIndex: 2, status: "rename" },
    { sourceIndex: 2, keptIndex: 1, status: "matches" },
    { sourceIndex: 3, keptIndex: undefined, status: "new" },
    { keptIndex: 0, status: "kept" },
  ]);
  assert.deepEqual(customFieldRows(main, {}).map(row => row.keptIndex), [0, 1, 2]);
  assert.deepEqual(customFieldRows(main, { fields: [field("Match"), field("Match")] }).map(row => row.status),
    ["matches", "shared", "kept", "kept"]);
});

test("same-name fields get distinct copies alongside existing and pending fields", () => {
  const join = planner({ fields: [field("Existing"), field("Region")] }, { fields: [field("Office")] },
    { fields: [field(" region "), field("Office", "different"), field("New"), field("Existing")] });
  const result = join([1, 2]);
  const choice = result.customFields.get(result.plan.sources[1]);
  assert.equal(choice.blocked, undefined);
  assert.deepEqual(choice.comparisons, [
    { status: "rename", keptIndex: 1, copyName: "region (2)" }, { status: "rename", copyName: "Office (2)" },
    { status: "new" }, { status: "matches" },
  ]);
  assert.equal(choice.count, 3);
  assert.deepEqual(result.newVault.items[0].fields, [field("Existing"), field("Region"), field("Office"),
    field("region (2)"), field("Office (2)", "different"), field("New")]);
  assert.deepEqual(summarizeJoin(result).sources[1].transfers, [{ kind: "fields", label: "3 custom fields · 2 renamed to avoid conflicts" }]);
});

test("skipping one field excludes only that record from numbered copies and the preview", () => {
  const source = { fields: [field("Code", "first"), field("Code", "second"), field("Extra")] };
  const join = planner({ fields: [field("Code")] }, source, { fields: [field("Independent")] });
  const skip = [getFieldKey(1, 0)];
  const result = join([1, 2], skip, [2]);
  const [partial, other] = result.plan.sources;
  const choice = result.customFields.get(partial);
  assert.deepEqual(choice.comparisons.map(field => field.status), ["skipped", "rename", "new"]);
  assert.equal(choice.count, 2);
  assert.equal(choice.skipped, 1);
  assert.deepEqual(result.newVault.items[0].fields,
    [field("Code"), field("Code (2)", "second"), field("Extra"), field("Independent")]);
  assert.deepEqual(result.newVault.items[1].fields, source.fields);
  assert.deepEqual(result.archived, [other]);
  assert.deepEqual([...result.archiveChoices.keys()], [other]);
  assert.deepEqual(summarizeJoin(result).sources[0].transfers, [{ kind: "fields", label: "2 custom fields · 1 renamed to avoid conflict" }]);
  assert.throws(() => join([1, 2], skip, [1, 2]), /archive approval/i);
});

test("a sibling TOTP choice cannot turn an explicitly skipped field into a numbered match", () => {
  const vault = testVault({ fields: [field("Code (2)", "same")] },
    { fields: [field("Code", "other")] }, { fields: [field("Code", "same")] });
  vault.items[1].login.totp = "synthetic";
  const [group] = findDuplicates(vault);
  const selected = [1, 2].map(entryIndex => ({ entryIndex, uriIndexes: [0] }));
  const join = options => prepareAutomaticJoin(vault, group, { mainIndex: 0, selections: selected, ...options });
  const excludedFields = new Set([getFieldKey(2, 0)]);
  const totp = { sourceIndex: 1 };
  const archiveApprovals = new Set([2]);
  for (const choice of [undefined, totp]) {
    const result = join({ excludedFields, totp: choice });
    assert.deepEqual(summarizeJoin(result).sources[1].fieldActions, ["skipped"]);
    assert.ok(!result.archiveChoices.has(result.plan.sources[1]));
  }
  assert.throws(() => join({ excludedFields, totp, archiveApprovals }), /archive approval/i);
  const included = join({ totp, archiveApprovals });
  assert.deepEqual(summarizeJoin(included).sources[1].fieldActions, ["matches"]);
  assert.ok(included.newVault.items[2].archivedDate);
});

test("numbered copies preserve records, avoid occupied names and are reused on repeated joins", () => {
  const originals = [field("Code"), field(" CODE (2) ")];
  const linked = { name: "Code", type: 3, linkedId: 100, value: null, extra: { preserved: true } };
  const source = { fields: [linked, field("Code", "new"), { ...linked }] };
  const result = planner({ fields: originals }, source)([1]);
  const kept = result.newVault.items[0];
  assert.deepEqual(kept.fields, [...originals, { ...linked, name: "Code (3)" }, field("Code (4)", "new")]);
  assert.deepEqual(result.newVault.items[1].fields, source.fields);
  const repeat = planner(kept, source)([1]);
  assert.equal(repeat.newVault, repeat.expectedVault);
  assert.deepEqual(summarizeJoin(repeat).sources[0].transfers, []);
  const { comparisons } = repeat.customFields.get(repeat.plan.sources[0]);
  assert.deepEqual(customFieldRows(kept, source, comparisons).map(row => row.keptIndex), [2, 3, undefined, 0, 1]);
});

test("an oversized numbered name blocks the whole copy, including valid sibling fields", () => {
  const name = "é".repeat(1800);
  const join = planner({ fields: [field(name)] }, { fields: [field("Valid"), field(name, "other")] });
  const result = join([1]);
  assert.match(result.customFields.get(result.plan.sources[0]).blocked, /too long/);
  assert.equal(result.newVault, result.expectedVault);
  assert.throws(() => join([1], [], [1]), /archive approval/i);
});

test("numbering cannot take another source field's original name", () => {
  const source = { fields: [field("Plan", "new"), field("Plan (2)", "new")] };
  const result = planner({ fields: [field("Plan")] }, source)([1]);
  assert.deepEqual(result.newVault.items[0].fields, [field("Plan"), field("Plan (3)", "new"), field("Plan (2)", "new")]);
});

test("numbering reuses gaps left by skipped siblings and blocked batches", () => {
  const main = { fields: [field("Code"), field("Code (4)", "four")] };
  const sources = [
    { fields: [field("Code", "three"), field("Code (2)", "reserved")] },
    { fields: [field("Code", "blocked"), field("Oversized", "a".repeat(3601))] },
    { fields: [field("Code", "two"), field("Code", "four"), field("Code", "five")] },
  ];
  const result = planner(main, ...sources)([1, 2, 3], [getFieldKey(1, 1)]);
  assert.deepEqual(result.newVault.items[0].fields, [
    ...main.fields, field("Code (3)", "three"), field("Code (2)", "two"), field("Code (5)", "five"),
  ]);
  assert.deepEqual(summarizeJoin(result).sources[2].fieldActions, ["rename", "matches", "rename"]);
});

test("unnamed fields preserve their full records, share exact copies and stay individually selectable", () => {
  const kept = field("", "kept");
  const extra = field("", "extra");
  const linked = { name: null, type: 3, linkedId: 100, value: null };
  const missing = { type: 2, value: "true", metadata: { original: true } };
  const blank = field("  ", "space");
  const source = { fields: [kept, extra, linked, blank, missing, { ...extra }, field("Named")] };
  const join = planner({ fields: [kept] }, source, { fields: [extra, field("", "last")] });
  const result = join([1, 2], [], [1]);
  const [first, second] = result.plan.sources;
  assert.deepEqual(result.customFields.get(first).comparisons.map(f => f.status),
    ["matches", "new", "new", "new", "new", "shared", "new"]);
  assert.deepEqual(result.customFields.get(second).comparisons.map(f => f.status), ["shared", "new"]);
  assert.deepEqual(result.newVault.items[0].fields, [kept, extra, linked, blank, missing, field("Named"), field("", "last")]);
  assert.deepEqual(result.newVault.items[1].fields, source.fields);
  assert.deepEqual(result.archived, [first]);
  const repeat = planner(result.newVault.items[0], source)([1]);
  assert.equal(repeat.newVault, repeat.expectedVault);
  const partial = join([1], [getFieldKey(1, 2)]);
  assert.deepEqual(partial.newVault.items[0].fields, [kept, extra, blank, missing, field("Named")]);
  assert.equal(partial.archiveChoices.size, 0);
  assert.equal(summarizeJoin(partial).sources[0].fieldActions[2], "skipped");
});

test("blocked sources and oversized unnamed fields never offer a copy", () => {
  const join = planner({}, { fields: [field("Extra")], reprompt: 1 },
    { fields: [field("", "x".repeat(3601))] });
  const result = join([1, 2]);
  for (const source of result.plan.sources) {
    const choice = result.customFields.get(source);
    assert.ok(choice.blocked);
    assert.deepEqual(choice.comparisons, source.entry.item.fields.map(() => ({ status: "unavailable" })));
  }
  assert.equal(result.newVault, result.expectedVault);
});

test("leaving fields on the source prevents archive even when another login copies them", () => {
  const join = planner({}, { fields: [field("Shared")] }, { fields: [field("Shared")] });
  const skip = [getFieldKey(1, 0)];
  for (const order of [[1, 2], [2, 1]]) {
    const result = join(order, skip, [2]);
    const skipped = result.customFields.get(result.plan.sources.find(source => source.entry.index === 1));
    assert.equal(skipped.skipped, 1);
    assert.equal(skipped.count, 0);
    assert.deepEqual([...result.archiveChoices.keys()].map(s => s.entry.index), [2]);
    assert.equal(result.newVault.items[1].archivedDate, undefined);
    assert.equal(result.newVault.items[0].fields.length, 1);
    assert.throws(() => join(order, skip, [2, 1]), /archive approval/i);
  }
});

test("a full note blocks only the next archive and preserves default field copies", () => {
  const join = planner({ notes: "m".repeat(3000) },
    { notes: "a".repeat(2400), fields: [field("A")] }, { notes: "b".repeat(2400), fields: [field("B")] });
  for (const order of [[1, 2], [2, 1]]) {
    for (const approved of order) {
      const result = join(order, [], [approved]);
      assert.deepEqual([...result.archiveChoices.keys()].map(s => s.entry.index), [approved]);
      assert.equal(result.newVault.items[0].fields.length, 2);
      assert.equal(result.newVault.items[0].notes.length, 5402);
      assert.match(result.retained[0].reasons.join(" "), /too long/);
      const active = summarizeJoin(result).sources.find(source => source.outcome === "active");
      assert.deepEqual(active.transfers.map(t => t.kind), ["fields"]);
    }
    assert.throws(() => join(order, [], order), /archive approval/i);
  }
  const oversized = planner({ notes: "m" }, { notes: "a".repeat(7200), fields: [field("A")] });
  const blocked = oversized([1]);
  assert.equal(blocked.archiveChoices.size, 0);
  assert.ok(blocked.newVault === blocked.expectedVault);
});

test("archiving a paragraph cannot enable another login’s blocked field", () => {
  const notes = "a".repeat(3800);
  const extra = "b".repeat(500);
  const combined = { notes: notes + "\n\n" + extra, fields: [field("Hidden")] };
  const join = planner({ notes }, { notes: extra }, combined);
  for (const approvals of [[], [1]]) {
    const result = join([1, 2], [], approvals);
    const source = result.plan.sources[1];
    assert.match(result.customFields.get(source).blocked, /too long/);
    assert.deepEqual(summarizeJoin(result).sources[1].fieldActions, ["unavailable"]);
    assert.equal(result.archiveChoices.has(source), false);
    assert.equal(result.newVault.items[0].fields, undefined);
    assert.equal(result.newVault.items[2], result.expectedVault.items[2]);
  }
  assert.throws(() => join([1, 2], [], [1, 2]), /archive approval/i);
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
  assert.deepEqual(summarizeJoin(result).sources[0].reused, ["Notes already included"]);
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

test("unchecking a shared field's supplier leaves a single copy and other approvals intact", () => {
  const shared = { fields: [field("Same")] };
  const join = planner({}, shared, shared, { fields: [field("Separate")] });
  const order = [1, 2, 3];
  const approvals = new Set([2, 3, 1]);
  const result = join(order, [], approvals);
  const remaining = withdrawArchiveApproval(result, approvals, 1);
  assert.deepEqual([...remaining], [2, 3]);
  const updated = join(order, [], remaining);
  assert.deepEqual(updated.newVault.items[0].fields, [field("Same"), field("Separate")]);
  assert.deepEqual(summarizeJoin(updated).sources.map(source => source.transfers.length), [1, 0, 1]);
});

test("withdrawing an archive preserves numbered copies and unrelated approvals", () => {
  const join = planner({ fields: [field("Code")] }, { fields: [field("Code", "one")] },
    { fields: [field("Code", "two")] }, { fields: [field("Independent")] });
  const approvals = new Set([1, 2, 3]);
  const order = [...approvals];
  const result = join(order, [], approvals);
  const remaining = withdrawArchiveApproval(result, approvals, 1);
  assert.deepEqual([...remaining], [2, 3]);
  assert.deepEqual(join(order, [], remaining).newVault.items[0].fields,
    [field("Code"), field("Code (2)", "one"), field("Code (3)", "two"), field("Independent")]);
  assert.deepEqual([...withdrawArchiveApproval(result, approvals, 2)], [1, 3]);
});

test("existing same-name fields are preserved and exact matches are reused in either order", () => {
  const first = field("Pin", "first");
  const second = field("PIN", "second");
  for (const fields of [[first, second], [second, first]]) {
    const join = planner({ fields }, { fields: [second, field("Extra")] }, { fields: [field("Other")] });
    const result = join([1, 2], [], [2]);
    assert.equal(result.customFields.get(result.plan.sources[0]).count, 1);
    assert.deepEqual([...result.archiveChoices.keys()].map(s => s.entry.index), [1, 2]);
    assert.deepEqual(result.newVault.items[0].fields, [...fields, field("Extra"), field("Other")]);
  }
});
