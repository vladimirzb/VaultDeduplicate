import { parse } from "tldts";
import { indexOriginalItems } from "./vaultState.ts";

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
  original: VaultItem | null | undefined;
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

// Compare domains that have already been normalized.
function compareNormalized(
  a: NormalizedDomain,
  b: NormalizedDomain
): DomainMatch | null {
  if (a.domain === b.domain) {
    return { type: "same-domain" };
  }

  // Avoid fuzzy comparisons involving Punycode.
  if (a.name.startsWith("xn--") || b.name.startsWith("xn--")) {
    return null;
  }

  const commonText = getCommonText(a.name, b.name);

  const similarity =
    commonText.length / Math.min(a.name.length, b.name.length);

  if (
    commonText.length < MINIMUM_COMMON_CHARACTERS ||
    similarity < MINIMUM_SIMILARITY
  ) {
    return null;
  }

  return {
    type: "similar-domain",
    commonText,
  };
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

  // A single link between two components is enough to explain their connection.
  function connect(a: number, b: number, left: NormalizedDomain, right: NormalizedDomain) {
    const first = root(a);
    const second = root(b);
    if (first === second) return;
    const domain = compareNormalized(left, right);
    if (!domain) return;
    parent.set(second, first);
    links.push({ a, b, domain });
  }

  // Connect exact matches first. Only one representative per domain needs fuzzy matching.
  type Representative = { index: number; domain: NormalizedDomain };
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
      if (first) connect(first.index, index, first.domain, domain);
      else domains.set(domain.domain, { index, domain });
    }
  }

  // Every qualifying fuzzy pair shares at least one five-character substring.
  // Check the original similarity threshold once per candidate, even for repeated text.
  const bySubstring = new Map<string, Representative[]>();
  for (const current of domains.values()) {
    const { name } = current.domain;
    if (name.startsWith("xn--")) continue;
    const candidates = new Set<Representative>();
    const substrings = new Set<string>();
    for (let i = 0; i <= name.length - MINIMUM_COMMON_CHARACTERS; i++) {
      substrings.add(name.slice(i, i + MINIMUM_COMMON_CHARACTERS));
    }
    for (const text of substrings) {
      const previous = bySubstring.get(text) ?? [];
      for (const candidate of previous) candidates.add(candidate);
      previous.push(current);
      bySubstring.set(text, previous);
    }
    for (const other of candidates) {
      connect(other.index, current.index, other.domain, current.domain);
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
    // Include ignored entries so a login keeps the same label throughout review.
    const names = new Map<string, number>();
    for (const index of indexes) {
      const { name } = vault.items[index];
      names.set(name, (names.get(name) ?? 0) + 1);
    }
    const entries = indexes.map(index => {
      const item = vault.items[index];
      return {
        index, item,
        displayName: names.get(item.name) === 1 ? item.name : `${item.name} · Item ${index + 1}`,
        original: item.id ? originals.get(item.id.toLowerCase()) : undefined,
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
