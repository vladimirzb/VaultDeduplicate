import { diffArrays } from "diff";
import type { DecryptedVault, VaultItem } from "@/lib/openInBitwarden";
import { isArchivedItem, originalIndex } from "./vaultState.ts";

type ItemState = "unchanged" | "modified" | "removed";
export type JsonLine = {
  number: number;
  text: string;
  masked?: string;
  type: "unchanged" | "removed" | "added";
  nameState?: ItemState;
};
type Row = { original: JsonLine | null; modified: JsonLine | null };
type Part = { lines: (mask: boolean) => string[]; item?: ItemState };
type Span = { part: Part; number: number; offset: number; count: number };
type Run = { start: number; original?: Span; modified?: Span; different: boolean };
type Range = { start: number; end: number };
type ChangedItem = { name: string; archived?: boolean };
export type ItemChanges = { removed: ChangedItem[]; modified: ChangedItem[] };

const namePrefix = '      "name": ';
const contextLines = 3;
const diffTimeoutMs = 2_000;
const hiddenValue = "••••••••";

function maskValue(_: string, value: unknown) {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? hiddenValue : value;
}

function itemPart(value: VaultItem, last: boolean, item: ItemState): Part {
  return {
    item,
    lines(mask) {
      const json = JSON.stringify(value, mask ? maskValue : undefined, 2);
      return (last ? json : json + ",").split("\n").map(line => "    " + line);
    },
  };
}

// Preserve every root property and its order. Split at the one placeholder inside items.
function frame(vault: DecryptedVault): [Part, Part] {
  const shell = { ...vault, items: vault.items.length ? [null] : [] };
  const lines = (mask: boolean) => JSON.stringify(shell, mask ? maskValue : undefined, 2).split("\n");
  const head = vault.items.length ? lines(false).indexOf('  "items": [') + 1 : lines(false).length;
  return [
    { lines: mask => lines(mask).slice(0, head) },
    { lines: mask => lines(mask).slice(head + 1) },
  ];
}

function appendEdits(
  edits: { added?: boolean; removed?: boolean; count: number }[],
  run: (oldCount: number, newCount: number, different: boolean) => void,
) {
  // Display adjacent deletions and insertions side by side.
  let deleted = 0, inserted = 0;
  for (const edit of edits) {
    if (edit.removed) deleted += edit.count;
    else if (edit.added) inserted += edit.count;
    else {
      run(deleted, inserted, true);
      deleted = inserted = 0;
      run(edit.count, edit.count, false);
    }
  }
  run(deleted, inserted, true);
}

function includeContext(ranges: Range[], start: number, count: number) {
  const previous = ranges.at(-1);
  const from = Math.max(0, start - contextLines);
  const end = start + count + contextLines;
  if (previous && from <= previous.end) previous.end = Math.max(previous.end, end);
  else ranges.push({ start: from, end });
}

function contextRanges(ranges: Range[], length: number) {
  // Each gap between context ranges occupies one separator row.
  const visible: (Range | null)[] = [];
  let end = 0, visibleLength = 0;
  for (const range of ranges) {
    if (end < range.start) visible.push(null);
    end = Math.min(length, range.end);
    visible.push({ start: range.start, end });
    visibleLength += end - range.start;
  }
  if (end < length) visible.push(null);
  visibleLength += visible.length - ranges.length;
  return { visible, visibleLength };
}

function readPage(runs: Run[], ranges: (Range | null)[], start: number, size: number) {
  const cache = new Map<Part, { text: string[]; masked: string[] }>();
  function line(span: Span | undefined, offset: number, type: JsonLine["type"]): JsonLine | null {
    if (!span || offset >= span.count) return null;
    const { part } = span;
    let lines = cache.get(part);
    if (!lines) {
      lines = { text: part.lines(false), masked: part.lines(true) };
      cache.set(part, lines);
    }
    const index = span.offset + offset;
    const text = lines.text[index];
    const nameState = text.startsWith(namePrefix) ? part.item : undefined;
    const masked = nameState || text === lines.masked[index] ? undefined : lines.masked[index] ?? hiddenValue;
    return { number: span.number + offset, text, masked, nameState, type };
  }

  const rows: (Row | null)[] = [];
  let cursor = 0;
  function appendRange(first: number, end: number) {
    for (let i = first; i < end && rows.length < size; i++) {
      while (cursor + 1 < runs.length && runs[cursor + 1].start <= i) cursor++;
      const run = runs[cursor];
      rows.push({
        original: line(run.original, i - run.start, run.different ? "removed" : "unchanged"),
        modified: line(run.modified, i - run.start, run.different ? "added" : "unchanged"),
      });
    }
  }

  for (const range of ranges) {
    if (rows.length === size) break;
    const count = range ? range.end - range.start : 1;
    if (start >= count) {
      start -= count;
      continue;
    }
    if (range) appendRange(range.start + start, range.end);
    else rows.push(null);
    start = 0;
  }
  return rows;
}

// Joins preserve survivor order. Keep offsets per item or edit, never a row per vault line.
export function buildJsonView(original: DecryptedVault | null, modified: DecryptedVault, names: string[]) {
  const changes: ItemChanges = { removed: [], modified: [] };
  const runs: Run[] = [];
  const ranges: Range[] = [];
  let length = 0, added = 0, removed = 0;
  let beforeNumber = 1, afterNumber = 1;
  let timedOut = false;
  const deadline = Date.now() + diffTimeoutMs;

  function append(left?: Part, right?: Part) {
    if (timedOut) return;
    const before = left?.lines(false) ?? [];
    const after = left === right ? before : right?.lines(false) ?? [];
    const name = left?.item === "modified" ? before.findIndex(line => line.startsWith(namePrefix)) : -1;
    let i = 0, j = 0;
    function run(oldCount: number, newCount: number, different: boolean) {
      const count = Math.max(oldCount, newCount);
      if (!count) return;
      runs.push({
        start: length,
        original: left && { part: left, number: beforeNumber, offset: i, count: oldCount },
        modified: right && { part: right, number: afterNumber, offset: j, count: newCount },
        different,
      });
      if (different) {
        removed += oldCount;
        added += newCount;
        includeContext(ranges, length, count);
      } else if (name >= i && name < i + oldCount) {
        includeContext(ranges, length + name - i, 1);
      }
      i += oldCount;
      j += newCount;
      beforeNumber += oldCount;
      afterNumber += newCount;
      length += count;
    }

    if (!left || !right || left === right) {
      run(before.length, after.length, !!left && !right);
      return;
    }
    const timeout = deadline - Date.now();
    const edits = timeout > 0 && diffArrays(before, after, { timeout });
    if (!edits) {
      timedOut = true;
      return;
    }
    appendEdits(edits, run);
  }

  const [head, tail] = frame(modified);
  // workingCopy shares all root properties. Only an empty items array changes the frame.
  const [oldHead, oldTail] = original && !modified.items.length ? frame(original) : [head, tail];
  append(original ? oldHead : undefined, head);
  let current = 0;
  const items = (original ?? modified).items;
  for (const [index, item] of items.entries()) {
    const last = index === items.length - 1;
    if (original && (current >= modified.items.length || originalIndex(modified, current) !== index)) {
      changes.removed.push({ name: names[index] });
      append(itemPart(item, last, "removed"));
      continue;
    }

    const next = modified.items[current++];
    const state = next === item ? "unchanged" : "modified";
    if (state === "modified") changes.modified.push({ name: names[index], archived: isArchivedItem(next) });
    const lastSurvivor = current === modified.items.length;
    const right = itemPart(next, lastSurvivor, state);
    // Removing the last item can also drop a comma on its unchanged predecessor.
    const left = state === "unchanged" && last === lastSurvivor ? right : itemPart(item, last, state);
    append(original ? left : undefined, right);
  }
  append(original ? oldTail : undefined, tail);

  const { visible, visibleLength } = contextRanges(ranges, length);

  function page(onlyChanges: boolean, start: number, size: number) {
    if (timedOut) return [];
    const rangesToShow = onlyChanges && original ? visible : [{ start: 0, end: length }];
    return readPage(runs, rangesToShow, start, size);
  }

  return { changes, added, removed, length, visibleLength, timedOut, page };
}
