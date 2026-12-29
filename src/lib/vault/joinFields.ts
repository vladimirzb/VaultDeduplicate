import type { VaultItem } from "@/lib/openInBitwarden";
import { recordIdentity } from "./additionalData.ts";
import type { DuplicateEntry } from "./findDuplicates.ts";
import { backupIdentity, tooLongForField } from "./joinKeys.ts";

export type FieldComparison = {
  status: "new" | "matches" | "shared" | "rename" | "skipped" | "unavailable";
  keptIndex?: number;
  copyName?: string;
};

type CustomField = NonNullable<VaultItem["fields"]>[number];

function fieldKey(field: CustomField) {
  const name = field.name?.trim().toLowerCase();
  // Distinct unnamed records can coexist. Only reuse an exact copy.
  return name ? "name:" + name : "unnamed:" + recordIdentity(field);
}

export function indexFields() {
  const names = new Map<string, number>();
  const records = new Map<string, number>();
  const numbered = new Map<string, { number: number; index: number }[]>();
  const next = new Map<string, number>();

  // Nonnegative indexes refer to the kept login. Pending copies have no owner there yet.
  function add(field: CustomField, index = -1) {
    const key = fieldKey(field);
    if (!names.has(key)) names.set(key, index);
    const identity = backupIdentity(field) ?? recordIdentity(field);
    if (!records.has(identity)) records.set(identity, index);

    const suffix = field.name?.match(/ \(([1-9]\d*)\)$/);
    if (!field.name || !suffix || Number(suffix[1]) < 2) return;
    const original = recordIdentity({ ...field, name: field.name.slice(0, suffix.index) });
    const copies = numbered.get(original) ?? [];
    copies.push({ number: Number(suffix[1]), index });
    numbered.set(original, copies);
  }

  return { names, records, numbered, next, add };
}

export function getFieldKey(entryIndex: number, fieldIndex: number) {
  return `${entryIndex}:${fieldIndex}`;
}

export function skippedFieldsLabel(count: number) {
  return `${count} custom field${count === 1 ? "" : "s"} skipped`;
}

function matchedField(index: number, skip: boolean, renamed: boolean, backup?: string): FieldComparison {
  if (skip && renamed) return { status: "skipped" };
  if (index < 0) return { status: skip ? "skipped" : "shared" };
  return backup || renamed ? { status: "matches", keptIndex: index } : { status: "matches" };
}

// Stage the selected fields before copying anything. A blocked field cancels the batch.
export function planFields(entry: DuplicateEntry, fields: ReturnType<typeof indexFields>, excluded: ReadonlySet<string>) {
  const incoming = entry.item.fields ?? [];
  const additions: CustomField[] = [];
  const staged = indexFields();
  const sourceKeys = new Set(incoming.map(fieldKey));
  let blocked: string | undefined;

  function numberedCopy(field: CustomField, key: string, name: string) {
    // Cache occupied slots across sources, but reserve sibling names only for this batch.
    let number = staged.next.get(key);
    if (number === undefined) {
      number = fields.next.get(key) ?? 2;
      while (fields.names.has(`${key} (${number})`)) number++;
      fields.next.set(key, number);
    }
    const occupied = (candidate: string) => fields.names.has(candidate) || staged.names.has(candidate) || sourceKeys.has(candidate);
    while (occupied(`${key} (${number})`)) number++;
    staged.next.set(key, number);
    const original = recordIdentity({ ...field, name });
    const copies = [...(fields.numbered.get(original) ?? []), ...(staged.numbered.get(original) ?? [])];
    const prior = copies.filter(c => c.number < number && !sourceKeys.has(`${key} (${c.number})`))
      .sort((a, b) => a.number - b.number)[0];
    return { match: prior?.index, copy: { ...field, name: `${name} (${number})` } };
  }

  function resolveCopy(field: CustomField, key: string, backup?: string) {
    const identity = backup ?? recordIdentity(field);
    const match = fields.records.get(identity) ?? staged.records.get(identity);
    const name = field.name?.trim();
    if (match === undefined && name && (fields.names.has(key) || staged.names.has(key))) {
      return numberedCopy(field, key, name);
    }
    return { match, copy: field };
  }

  const comparisons = incoming.map<FieldComparison>((field, index) => {
    const skip = excluded.has(getFieldKey(entry.index, index));
    const key = fieldKey(field);
    const backup = backupIdentity(field);
    const { match, copy } = resolveCopy(field, key, backup);
    if (match !== undefined) return matchedField(match, skip, copy !== field, backup);
    if ((copy.name && tooLongForField(copy.name)) || (field.value && tooLongForField(field.value))) {
      blocked = "A custom field is too long to copy";
      return { status: "unavailable" };
    }
    if (!skip) {
      additions.push(copy);
      staged.add(copy);
    }
    if (copy === field || !copy.name) return { status: skip ? "skipped" : "new" };
    const keptIndex = fields.names.get(key) ?? -1;
    const comparison: FieldComparison = skip ? { status: "skipped" } : { status: "rename", copyName: copy.name };
    if (keptIndex >= 0) comparison.keptIndex = keptIndex;
    return comparison;
  });
  return { additions, comparisons, blocked };
}
