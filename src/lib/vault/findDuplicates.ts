import { parse } from "tldts";
import { indexOriginalItems, originalIndex } from "./vaultState.ts";

import type {
  DecryptedVault,
  VaultItem,
} from "@/lib/openInBitwarden";

type NormalizedDomain = {
  domain: string;
  name: string;
};

type DomainMatch =
  | { type: "same-domain" }
  | { type: "similar-domain"; commonText: string };

export type DuplicateEntry = {
  index: number;
  item: VaultItem;
  displayName: string;
  original: VaultItem;
  uniqueId: boolean;
  totpStatus: "absent" | "invalid" | "configured";
  hasPasskey: boolean;
};

export function getTotpStatus(value?: string | null): DuplicateEntry["totpStatus"] {
  if (!value) return "absent";
  return value.trim() ? "configured" : "invalid";
}

export function isProtectedLogin(entry: DuplicateEntry) {
  return entry.totpStatus !== "absent" || entry.hasPasskey;
}

export type DuplicateGroup = {
  id: number;
  username: string;
  entries: DuplicateEntry[];
  matches: ScanMatch[];
  passwordStatus: "match" | "different" | "unknown";
  protectedCount: number;
};

const MINIMUM_COMMON_CHARACTERS = 5;
const MINIMUM_SIMILARITY = 0.35;

export function parseHttpUrl(uri: unknown): URL | null {
  if (typeof uri !== "string") {
    return null;
  }

  const text = uri.trim();
  if (!text) {
    return null;
  }

  try {
    const url = new URL(
      text.includes("://") ? text : `https://${text}`
    );

    return url.protocol === "http:" || url.protocol === "https:"
      ? url
      : null;
  } catch {
    return null;
  }
}

// Extract a registrable domain using both public and private suffixes.
export function getNormalizedDomain(url: URL): NormalizedDomain | null {
  if (url.username || url.password) {
    return null;
  }

  try {
    const result = parse(url.hostname, {
      allowPrivateDomains: true,
    });

    if (
      result.isIp ||
      (!result.isIcann && !result.isPrivate) ||
      !result.domain ||
      !result.domainWithoutSuffix
    ) {
      return null;
    }

    return {
      domain: result.domain,
      name: result.domainWithoutSuffix,
    };
  } catch {
    return null;
  }
}

// Find the longest common contiguous substring using one array.
function getCommonText(a: string, b: string): string {
  const lengths = new Array<number>(b.length + 1).fill(0);

  let bestLength = 0;
  let end = 0;

  for (let i = 1; i <= a.length; i++) {
    for (let j = b.length; j > 0; j--) {
      const length =
        a[i - 1] === b[j - 1]
          ? (lengths[j - 1] ?? 0) + 1
          : 0;

      lengths[j] = length;

      if (length > bestLength) {
        bestLength = length;
        end = i;
      }
    }
  }

  return a.slice(end - bestLength, end);
}

// Compare passwords without exposing their values.
function comparePasswords(
  entries: DuplicateEntry[]
): DuplicateGroup["passwordStatus"] {
  const passwords = entries
    .map((entry) => entry.item.login?.password)
    .filter((password): password is string => {
      return typeof password === "string" && password !== "";
    });

  if (new Set(passwords).size > 1) {
    return "different";
  }

  return passwords.length > 0 && passwords.length === entries.length
    ? "match"
    : "unknown";
}

type ScanEntry = { index: number; uris: string[] };
type ScanMatch = { a: number; b: number; domain: DomainMatch };
export type ScanGroup = { indexes: number[]; matches: ScanMatch[] };

export function isActiveLogin(item: VaultItem) {
  return item.type === 1 && !item.deletedDate && item.archivedDate == null;
}

// Only send indexes and URLs to the worker. Each bucket has one exact, case-sensitive username.
export function scanInput(vault: DecryptedVault): ScanEntry[][] {
  const buckets = new Map<string, ScanEntry[]>();
  vault.items.forEach((item, index) => {
    const username = item.login?.username;
    if (!isActiveLogin(item) || !username?.trim()) return;
    const uris = item.login?.uris?.flatMap(record => record?.uri ? [record.uri] : []);
    if (!uris?.length) return;
    const bucket = buckets.get(username) ?? [];
    bucket.push({ index, uris });
    buckets.set(username, bucket);
  });
  return [...buckets.values()].filter(bucket => bucket.length > 1);
}

function scanBucket(entries: ScanEntry[], cache: Map<string, NormalizedDomain | null>): ScanGroup[] {
  const parent = new Map<number, number>();
  const links: ScanMatch[] = [];

  function root(index: number): number {
    while (parent.has(index)) {
      const next = parent.get(index)!;
      parent.set(index, parent.get(next) ?? next);
      index = next;
    }
    return index;
  }

  type Representative = NormalizedDomain & { index: number };

  // Only find the longest shared text for links needed to explain the group.
  function connect(left: Representative, right: Representative) {
    if (left.index > right.index) [left, right] = [right, left];
    const a = left.index;
    const b = right.index;
    const first = root(a);
    const second = root(b);
    if (first === second) return;
    const domain: DomainMatch = left.domain === right.domain
      ? { type: "same-domain" }
      : { type: "similar-domain", commonText: getCommonText(left.name, right.name) };
    parent.set(second, first);
    links.push({ a, b, domain });
  }

  // Connect exact matches first. Only one representative per domain needs fuzzy matching.
  const domains = new Map<string, Representative>();
  for (const { index, uris } of entries) {
    for (const uri of uris) {
      let domain = cache.get(uri);
      if (domain === undefined) {
        const url = parseHttpUrl(uri);
        domain = url ? getNormalizedDomain(url) : null;
        cache.set(uri, domain);
      }
      if (!domain) continue;
      const first = domains.get(domain.domain);
      const current = { index, ...domain };
      if (first) connect(first, current);
      else domains.set(domain.domain, current);
    }
  }

  // The shorter name sets the threshold. Index each name at its own minimum,
  // and check it against all smaller thresholds already seen.
  function minimumLength({ name }: Representative) {
    return Math.max(MINIMUM_COMMON_CHARACTERS, Math.ceil(name.length * MINIMUM_SIMILARITY));
  }
  const fuzzy = [...domains.values()].filter(({ name }) =>
    !name.startsWith("xn--") && name.length >= MINIMUM_COMMON_CHARACTERS
  );
  fuzzy.sort((a, b) => minimumLength(a) - minimumLength(b));
  const byLength = new Map<number, Map<string, Representative>>();
  for (const current of fuzzy) {
    const { name } = current;
    const minimum = minimumLength(current);
    if (!byLength.has(minimum)) byLength.set(minimum, new Map());
    for (const [size, substrings] of byLength) {
      for (let i = 0; i <= name.length - size; i++) {
        const text = name.slice(i, i + size);
        // Every hit meets the threshold. One representative connects all such names.
        const previous = substrings.get(text);
        if (previous) connect(previous, current);
        else if (size === minimum) substrings.set(text, current);
      }
    }
  }

  const groups = new Map<number, ScanGroup>();
  for (const { index } of entries) {
    const id = root(index);
    const group = groups.get(id) ?? { indexes: [], matches: [] };
    group.indexes.push(index);
    groups.set(id, group);
  }
  for (const link of links) groups.get(root(link.a))!.matches.push(link);
  return [...groups.values()].filter(group => group.indexes.length > 1);
}

export function scanDuplicates(buckets: ScanEntry[][]): ScanGroup[] {
  const cache = new Map<string, NormalizedDomain | null>();
  return buckets.flatMap(entries => scanBucket(entries, cache));
}

// Bind results to the exact snapshot checked by the join dialog.
export function duplicateGroups(vault: DecryptedVault, groups: ScanGroup[], originals = indexOriginalItems(vault)): DuplicateGroup[] {
  return groups.map(({ indexes, matches }) => {
    const entries = indexes.map(index => {
      const item = vault.items[index];
      const position = originalIndex(vault, index);
      return {
        index, item,
        displayName: originals.displayNames[position],
        original: originals.items[position],
        uniqueId: !!item.id && !!originals.byId.get(item.id.toLowerCase()),
        totpStatus: getTotpStatus(item.login?.totp),
        hasPasskey: !!item.login?.fido2Credentials?.length,
      };
    });
    return {
      id: indexes[0],
      username: entries[0].item.login!.username!,
      entries,
      matches,
      passwordStatus: comparePasswords(entries),
      protectedCount: entries.filter(isProtectedLogin).length,
    };
  });
}

export function findDuplicates(vault: DecryptedVault): DuplicateGroup[] {
  return duplicateGroups(vault, scanDuplicates(scanInput(vault)));
}
