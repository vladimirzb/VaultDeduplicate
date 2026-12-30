import { parse } from "tldts";
import type { DecryptedVault, VaultItem } from "../openInBitwarden.ts";
import { indexOriginalItems, originalIndex } from "./vaultState.ts";

type NormalizedDomain = {
  domain: string;
  name: string;
};

export type DetectionMode = "strict" | "balanced" | "broad";

type DomainMatch =
  | { type: "same-domain"; site: string }
  | { type: "similar-domain"; commonText: string };

export type DuplicateEntry = {
  index: number;
  item: VaultItem;
  displayName: string;
  original: VaultItem;
  totpStatus: "absent" | "invalid" | "configured";
  totpLabel: string;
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
  selected?: true;
  username: string;
  entries: DuplicateEntry[];
  matches: ScanMatch[];
  sharesDomain: boolean;
  passwordStatus: "match" | "different" | "unknown";
  protectedCount: number;
};

const MINIMUM_COMMON_CHARACTERS = 5;
const MINIMUM_SIMILARITY = 0.35;
export const uriMatch = { baseDomain: 0, host: 1, startsWith: 2, exact: 3, regex: 4, never: 5 } as const;
const siteRules: number[] = [uriMatch.baseDomain, uriMatch.host, uriMatch.startsWith, uriMatch.exact];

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
      /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`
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
export type ScanGroup = { indexes: number[]; matches: ScanMatch[]; sharesDomain: boolean };

export function isActiveLogin(item: VaultItem) {
  return item.type === 1 && !!item.login && !item.deletedDate && item.archivedDate == null;
}

// Only send indexes and URLs to the worker. Each bucket has one exact, case-sensitive username.
export function scanInput(vault: DecryptedVault): ScanEntry[][] {
  const buckets = new Map<string, ScanEntry[]>();
  vault.items.forEach((item, index) => {
    const username = item.login?.username;
    if (!isActiveLogin(item) || !username?.trim()) return;
    // Regular expressions, Never and unknown rules cannot establish a website match.
    const uris = item.login?.uris?.flatMap(record =>
      record?.uri && (record.match == null || siteRules.includes(record.match)) ? [record.uri] : []);
    if (!uris?.length) return;
    const bucket = buckets.get(username) ?? [];
    bucket.push({ index, uris });
    buckets.set(username, bucket);
  });
  return [...buckets.values()].filter(bucket => bucket.length > 1);
}

type Representative = NormalizedDomain & { index: number };

function connectSimilarDomains(
  domains: Representative[],
  connect: (left: Representative, right: Representative) => void
) {
  // The shorter name sets the threshold. Index each name at its own minimum,
  // and check it against all smaller thresholds already seen.
  function minimumLength({ name }: Representative) {
    return Math.max(MINIMUM_COMMON_CHARACTERS, Math.ceil(name.length * MINIMUM_SIMILARITY));
  }
  const byLength = new Map<number, Map<string, Representative>>();
  function connectSimilar(current: Representative) {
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

  const fuzzy = domains.filter(({ name }) =>
    !name.startsWith("xn--") && name.length >= MINIMUM_COMMON_CHARACTERS
  );
  fuzzy.sort((a, b) => minimumLength(a) - minimumLength(b));
  fuzzy.forEach(connectSimilar);
}

function scanBucket(entries: ScanEntry[], cache: Map<string, NormalizedDomain | null>, mode: DetectionMode): ScanGroup[] {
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

  function domainFor(uri: string) {
    const cached = cache.get(uri);
    if (cached !== undefined) return cached;
    const url = parseHttpUrl(uri);
    const domain = url ? getNormalizedDomain(url) : null;
    if (domain && url && mode === "strict") domain.domain = url.hostname.replace(/\.$/, "");
    cache.set(uri, domain);
    return domain;
  }

  // Only find the longest shared text for links needed to explain the group.
  function connect(left: Representative, right: Representative) {
    if (left.index > right.index) [left, right] = [right, left];
    const a = left.index;
    const b = right.index;
    const first = root(a);
    const second = root(b);
    if (first === second) return;
    const domain: DomainMatch = left.domain === right.domain
      ? { type: "same-domain", site: left.domain }
      : { type: "similar-domain", commonText: getCommonText(left.name, right.name) };
    parent.set(second, first);
    links.push({ a, b, domain });
  }

  // Connect exact matches first. Only one representative per domain needs fuzzy matching.
  const domains = new Map<string, Representative & { count: number; lastIndex: number }>();
  for (const { index, uris } of entries) {
    for (const uri of uris) {
      const domain = domainFor(uri);
      if (!domain) continue;
      const first = domains.get(domain.domain);
      const current = { index, ...domain };
      if (!first) domains.set(domain.domain, { ...current, count: 1, lastIndex: index });
      else if (first.lastIndex !== index) {
        first.lastIndex = index;
        first.count++;
        connect(first, current);
      }
    }
  }

  if (mode === "broad") connectSimilarDomains([...domains.values()], connect);

  const groups = new Map<number, ScanGroup>();
  for (const { index } of entries) {
    const id = root(index);
    const group = groups.get(id) ?? { indexes: [], matches: [], sharesDomain: false };
    group.indexes.push(index);
    groups.set(id, group);
  }
  for (const link of links) groups.get(root(link.a))!.matches.push(link);
  // Exact links can form a chain without one domain shared by every login.
  for (const { index, count } of domains.values()) {
    if (count < 2) continue;
    const group = groups.get(root(index))!;
    if (count === group.indexes.length) group.sharesDomain = true;
  }
  return [...groups.values()].filter(group => group.indexes.length > 1);
}

export function scanDuplicates(buckets: ScanEntry[][], mode: DetectionMode = "balanced"): ScanGroup[] {
  const cache = new Map<string, NormalizedDomain | null>();
  return buckets.flatMap(entries => scanBucket(entries, cache, mode));
}

// Bind results to the exact snapshot checked by the join dialog.
export function duplicateGroups(vault: DecryptedVault, groups: ScanGroup[], originals = indexOriginalItems(vault)): DuplicateGroup[] {
  return groups.map(({ indexes, matches, sharesDomain }) => {
    // Number keys once in group order, before choosing a main login or ignoring sources.
    const totpLabels = new Map<string, string>();
    const entries = indexes.map(index => {
      const item = vault.items[index];
      const position = originalIndex(vault, index);
      const key = item.login?.totp;
      const totpStatus = getTotpStatus(key);
      if (key && totpStatus === "configured" && !totpLabels.has(key)) totpLabels.set(key, `Key ${totpLabels.size + 1}`);
      return {
        index, item,
        displayName: originals.displayNames[position],
        original: originals.items[position],
        totpStatus,
        totpLabel: key ? totpLabels.get(key) ?? "Invalid" : "None",
        hasPasskey: !!item.login?.fido2Credentials?.length,
      };
    });
    return {
      id: indexes[0],
      username: entries[0].item.login?.username ?? "",
      entries,
      matches,
      sharesDomain,
      passwordStatus: comparePasswords(entries),
      protectedCount: entries.filter(isProtectedLogin).length,
    };
  });
}

export function selectedLoginGroup(
  vault: DecryptedVault,
  indexes: readonly number[],
  originals = indexOriginalItems(vault)
): DuplicateGroup {
  if (indexes.length < 2 || new Set(indexes).size !== indexes.length) {
    throw new Error("Select at least two distinct logins.");
  }
  for (const index of indexes) {
    if (!Number.isInteger(index) || !vault.items[index] || !isActiveLogin(vault.items[index])) {
      throw new Error("Only active logins can be joined.");
    }
  }
  const [group] = duplicateGroups(vault, [{ indexes: [...indexes], matches: [], sharesDomain: false }], originals);
  const sameUser = group.username.trim() && group.entries.every(entry => entry.item.login?.username === group.username);
  return { ...group, selected: true, username: sameUser ? group.username : "" };
}

export function findDuplicates(vault: DecryptedVault, mode: DetectionMode = "balanced"): DuplicateGroup[] {
  return duplicateGroups(vault, scanDuplicates(scanInput(vault), mode));
}
