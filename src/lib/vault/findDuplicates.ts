import { parse } from "tldts";

import type {
  DecryptedVault,
  VaultItem,
} from "@/lib/openInBitwarden";

type NormalizedDomain = {
  domain: string;
  name: string;
};

type DomainMatch = {
  type: "same-domain" | "similar-domain";
  domainA: string;
  domainB: string;
  commonText: string;
  similarity: number;
};

export type DuplicateEntry = {
  index: number;
  item: VaultItem;
  hasTotp: boolean;
  hasPasskey: boolean;
};

export type DuplicateMatch = {
  entryA: DuplicateEntry;
  entryB: DuplicateEntry;
  domain: DomainMatch;
};

export type DuplicateGroup = {
  id: number;
  username: string;
  entries: DuplicateEntry[];
  matches: DuplicateMatch[];
  passwordStatus: "match" | "different" | "unknown";
  hasTotp: boolean;
  hasPasskey: boolean;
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
    return {
      type: "same-domain",
      domainA: a.domain,
      domainB: b.domain,
      commonText: a.name,
      similarity: 1,
    };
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
    domainA: a.domain,
    domainB: b.domain,
    commonText,
    similarity,
  };
}

// Normalize all valid domains belonging to an item.
function getDomains(
  item: VaultItem,
  normalizedUrls: Map<string, NormalizedDomain | null>
): NormalizedDomain[] {
  const uris = item.login?.uris;

  if (!Array.isArray(uris)) {
    return [];
  }

  const domains: NormalizedDomain[] = [];
  for (const entry of uris) {
    const uri = entry?.uri;
    if (typeof uri !== "string") continue;

    let domain = normalizedUrls.get(uri);
    if (domain === undefined) {
      const url = parseHttpUrl(uri);
      domain = url ? getNormalizedDomain(url) : null;
      normalizedUrls.set(uri, domain);
    }
    if (domain) domains.push(domain);
  }
  return domains;
}

// Prioritize exact matches over similar domains.
function getBestMatch(
  domainsA: NormalizedDomain[],
  domainsB: NormalizedDomain[]
): DomainMatch | null {
  let best: DomainMatch | null = null;

  for (const a of domainsA) {
    for (const b of domainsB) {
      const match = compareNormalized(a, b);

      if (!match) {
        continue;
      }

      if (match.type === "same-domain") {
        return match;
      }

      if (!best || match.similarity > best.similarity) {
        best = match;
      }
    }
  }

  return best;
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

// Group active logins by their exact username.
function groupByUsername(
  vault: DecryptedVault
): Map<string, DuplicateEntry[]> {
  const groups = new Map<string, DuplicateEntry[]>();

  vault.items.forEach((item, index) => {
    const login = item.login;
    const username = login?.username;

    if (
      item.type !== 1 ||
      item.deletedDate ||
      typeof username !== "string" ||
      !username.trim()
    ) {
      return;
    }

    const entry: DuplicateEntry = {
      index,
      item,
      hasTotp:
        typeof login?.totp === "string" &&
        login.totp.trim() !== "",
      hasPasskey:
        Array.isArray(login?.fido2Credentials) &&
        login.fido2Credentials.length > 0,
    };

    const group = groups.get(username);

    if (group) {
      group.push(entry);
    } else {
      groups.set(username, [entry]);
    }
  });

  return groups;
}

// Connect matching entries and collect their duplicate groups.
function getDuplicateGroups(
  username: string,
  entries: DuplicateEntry[],
  normalizedUrls: Map<string, NormalizedDomain | null>
): DuplicateGroup[] {
  const connections = new Map<DuplicateEntry, DuplicateMatch[]>();

  // Normalize domains only once per entry.
  const prepared = entries.map((entry) => {
    connections.set(entry, []);

    return {
      entry,
      domains: getDomains(entry.item, normalizedUrls),
    };
  });

  // Compare each pair only once.
  for (const [i, a] of prepared.entries()) {
    for (let j = i + 1; j < prepared.length; j++) {
      const b = prepared[j];
      const domain = getBestMatch(a.domains, b.domains);

      if (!domain) {
        continue;
      }

      const match: DuplicateMatch = {
        entryA: a.entry,
        entryB: b.entry,
        domain,
      };

      connections.get(a.entry)?.push(match);
      connections.get(b.entry)?.push(match);
    }
  }

  const visited = new Set<DuplicateEntry>();
  const duplicates: DuplicateGroup[] = [];

  // Traverse connected entries to form disjoint groups.
  for (const entry of entries) {
    if (visited.has(entry)) {
      continue;
    }

    const group: DuplicateEntry[] = [];
    const matches = new Set<DuplicateMatch>();
    const pending = [entry];

    while (pending.length > 0) {
      const current = pending.pop();

      if (!current || visited.has(current)) {
        continue;
      }

      visited.add(current);
      group.push(current);

      for (const match of connections.get(current) ?? []) {
        matches.add(match);

        const neighbor =
          match.entryA === current ? match.entryB : match.entryA;

        if (!visited.has(neighbor)) {
          pending.push(neighbor);
        }
      }
    }

    if (group.length < 2) {
      continue;
    }

    duplicates.push({
      id: entry.index,
      username,
      entries: group,
      matches: Array.from(matches),
      passwordStatus: comparePasswords(group),
      hasTotp: group.some((entry) => entry.hasTotp),
      hasPasskey: group.some((entry) => entry.hasPasskey),
    });
  }

  return duplicates;
}

// Find potential duplicate login items in the vault.
export function findDuplicates(vault: DecryptedVault): DuplicateGroup[] {
  const normalizedUrls = new Map<string, NormalizedDomain | null>();
  return [...groupByUsername(vault)].flatMap(([username, entries]) => {
    return entries.length > 1
      ? getDuplicateGroups(username, entries, normalizedUrls)
      : [];
  });
}
