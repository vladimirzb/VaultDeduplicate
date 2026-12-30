import type { VaultItem, VaultUri } from "../openInBitwarden.ts";
import { compatibleRecords } from "./additionalData.ts";
import {
  getNormalizedDomain,
  isActiveLogin,
  parseHttpUrl,
  uriMatch,
  type DuplicateEntry,
  type DuplicateGroup,
} from "./findDuplicates.ts";
import { getRevision, getWarnings, type JoinSource } from "./joinSource.ts";

export { extraFieldsWarning, getRevision, normalizeValue, passkeyWarning, type JoinSource } from "./joinSource.ts";

export type JoinUri = {
  record: VaultUri;
  index: number;
  uri: string;
  match: number | null;
};

export type JoinSelection = {
  entryIndex: number;
  uriIndexes: number[];
};

export const expandedAutofillWarning = "Expands where this login can autofill";
export const backupPrefix = { passkey: "Passkey backup · ", totp: "TOTP backup · " };

// Generated backup IDs are the first 13 characters of a random UUID.
export function backupKind(field: { type?: number | null; name?: string | null }) {
  if (field.type !== 1 || !field.name) return;
  for (const kind of ["totp", "passkey"] as const) {
    const prefix = backupPrefix[kind];
    if (field.name.startsWith(prefix) && /^[0-9a-f]{8}-[0-9a-f]{4}$/.test(field.name.slice(prefix.length))) return kind;
  }
}

export type JoinUrl = {
  uri: string;
  match: number | null;
  sharedNumber?: number;
  sources: Set<JoinSource>;
  records: [VaultUri, ...VaultUri[]];
  warnings: string[];
};

export function requiresReview(url: JoinUrl) {
  return url.warnings.length > 0;
}

export function urlOmission(url: JoinUrl, verified: ReadonlySet<string>, excluded?: ReadonlySet<string>) {
  const key = getUrlKey(url);
  if (excluded?.has(key)) return "Excluded from this join";
  if (requiresReview(url) && !verified.has(key)) return "URL requires verification";
}

export type JoinPlan = {
  main: DuplicateEntry;
  urlsToAdd: JoinUrl[];
  skipped: { url: JoinUrl; reason: string }[];
  sources: JoinSource[];
  ignored: DuplicateEntry[];
};

// Identify all entries sharing the latest revision.
export function getRecentItems(group: DuplicateGroup): Set<number> {
  let latestRevision: string | null = null;
  const recentItems = new Set<number>();

  for (const entry of group.entries) {
    const revision = getRevision(entry);

    if (revision === null || (latestRevision !== null && revision < latestRevision)) {
      continue;
    }

    if (latestRevision === null || revision > latestRevision) {
      latestRevision = revision;
      recentItems.clear();
    }

    recentItems.add(entry.index);
  }

  return recentItems;
}

const shortDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const preciseDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

export function formatRevision(entry: DuplicateEntry): string {
  return formatItemDate(getRevision(entry));
}

export function formatItemDate(utc: string | null): string {
  if (utc === null) return "Unknown";
  const time = new Date(utc + "Z");
  const fraction = utc.split(".")[1].replace(/0+$/, "");
  if (!fraction && time.getSeconds() === 0) return shortDate.format(time);
  return preciseDate.formatToParts(time).map(part =>
    part.type === "second" && fraction ? part.value + "." + fraction : part.value
  ).join("");
}

// Bitwarden URI match detection labels.
const matchTypes = ["Base domain", "Host", "Starts with", "Exact", "Regular expression", "Never"];

export function getMatchType(match: number | null): string {
  if (match === null) return "Default";
  return Number.isInteger(match) ? matchTypes[match] ?? "Unknown" : "Unknown";
}

// Preserve original URLs and match detection rules.
export function getUrls(item: VaultItem): JoinUri[] {
  const uris = item.login?.uris;

  if (!Array.isArray(uris)) return [];
  const result: JoinUri[] = [];
  uris.forEach((record, index) => {
    if (typeof record?.uri !== "string" || !record.uri.trim()) return;
    const match = record.match ?? null;
    if (match !== null && (!Number.isInteger(match) || match < 0 || match >= matchTypes.length)) return;
    result.push({ record, index, uri: record.uri, match });
  });
  return result;
}

// Compare both URL text and match detection rules.
export function getUrlKey(
  url: Pick<JoinUri, "uri" | "match">
): string {
  return JSON.stringify([url.uri, url.match]);
}

// Infer scope only for literal web destinations with an explicit, bounded match rule.
function getWebScope(uri: Pick<JoinUri, "uri" | "match">) {
  const { match } = uri;
  if (
    (match !== uriMatch.baseDomain && match !== uriMatch.host && match !== uriMatch.exact) ||
    !/^https?:\/\/[^/]/i.test(uri.uri) ||
    /[\s\\]/u.test(uri.uri)
  ) {
    return null;
  }

  const url = parseHttpUrl(uri.uri);
  const domain = url && getNormalizedDomain(url);
  return url && domain ? { domain: domain.domain, origin: url.origin, match } : null;
}

function getUrlScopeWarning(
  url: JoinUrl,
  mainScopes: NonNullable<ReturnType<typeof getWebScope>>[]
): string | null {
  const target = getWebScope(url);
  if (!target) {
    return "Verify this URL and match rule manually";
  }

  const covered = mainScopes.some((main) => {
    if (main.match === uriMatch.baseDomain) {
      return main.domain === target.domain;
    }
    return main.match === uriMatch.host && target.match !== uriMatch.baseDomain && main.origin === target.origin;
  });

  return covered ? null : expandedAutofillWarning;
}

type Proposal = { url: JoinUri; source: JoinSource };

function collectProposals(
  mainEntry: DuplicateEntry,
  remaining: Map<number, DuplicateEntry>,
  selections: JoinSelection[],
  existingKeys: Set<string>,
) {
  const sources: JoinSource[] = [];
  const skipped: JoinPlan["skipped"] = [];

  const proposals: Proposal[] = [];

  // Removing each selection rejects the kept login and repeated sources.
  for (const selection of selections) {
    const sourceEntry = remaining.get(selection.entryIndex);
    if (!sourceEntry) {
      throw new Error("Invalid join selection");
    }
    remaining.delete(selection.entryIndex);

    const sourceUrls = getUrls(sourceEntry.item);
    const urlIndexes = new Set(selection.uriIndexes);

    const selectedUrls = sourceUrls.filter(url => urlIndexes.has(url.index));

    if (selectedUrls.length !== urlIndexes.size) {
      throw new Error("Invalid URL selection");
    }

    const source = getWarnings(mainEntry, sourceEntry);
    // Warn if removing an item would discard unselected URLs.
    if (sourceUrls.some(url => !urlIndexes.has(url.index) && !existingKeys.has(getUrlKey(url)))) {
      source.warnings.push("Some URLs will not be transferred");
    }

    const originalUris = sourceEntry.item.login?.uris;

    // Protect items containing unsupported URL records.
    if (originalUris != null && (!Array.isArray(originalUris) || originalUris.length !== sourceUrls.length)) {
      source.warnings.push("Contains unsupported URL records");
      const supported = new Set(sourceUrls.map(url => url.index));
      if (Array.isArray(originalUris)) originalUris.forEach((record, index) => {
        if (supported.has(index)) return;
        skipped.push({
          url: { uri: record?.uri ?? "", match: record?.match ?? null, records: [record], sources: new Set([source]), warnings: [] },
          reason: "Unsupported URL record",
        });
      });
    }

    sources.push(source);

    for (const url of selectedUrls) {
      proposals.push({ url, source });
    }
  }
  return { sources, skipped, proposals };
}

function rulesByAddress(mainRecords: VaultUri[], proposals: Proposal[]) {
  // Even an unsupported rule on the kept login can conflict with a selected URL.
  const rulesByUrl = new Map<string, Set<number | null>>();
  for (const record of [...mainRecords, ...proposals.map(({ url }) => url)]) {
    if (!record?.uri) continue;
    const rules = rulesByUrl.get(record.uri) ?? new Set<number | null>();
    rules.add(record.match ?? null);
    rulesByUrl.set(record.uri, rules);
  }
  return rulesByUrl;
}

function selectJoinEntries(group: DuplicateGroup, mainIndex: number, selections: JoinSelection[]) {
  if (group.entries.some(entry => !isActiveLogin(entry.item))) {
    throw new Error("Only active logins can be joined.");
  }
  const remaining = new Map(group.entries.map(entry => [entry.index, entry]));
  const mainEntry = remaining.get(mainIndex);

  if (!mainEntry) {
    throw new Error("Select a main item");
  }
  remaining.delete(mainIndex);

  if (selections.length === 0) {
    throw new Error("Select at least one item to join");
  }

  const mainRecords = mainEntry.item.login?.uris ?? [];
  if (!Array.isArray(mainRecords)) {
    throw new Error("The main item contains invalid URL records");
  }
  return { mainEntry, remaining, mainRecords };
}

export function generateJoinPlan(
  group: DuplicateGroup,
  mainIndex: number,
  selections: JoinSelection[]
): JoinPlan {
  const { mainEntry, remaining, mainRecords } = selectJoinEntries(group, mainIndex, selections);
  const mainUrls = getUrls(mainEntry.item);
  const mainScopes = mainUrls.flatMap((uri) => {
    const scope = getWebScope(uri);
    return scope ? [scope] : [];
  });

  const existingKeys = new Set(mainUrls.map(getUrlKey));
  const { sources, skipped, proposals } = collectProposals(mainEntry, remaining, selections, existingKeys);
  const rulesByUrl = rulesByAddress(mainRecords, proposals);

  function groupUrls() {
    const byUrlAndRule = new Map<string, JoinUrl>();

    for (const { url, source } of proposals) {
      const key = getUrlKey(url);
      if (existingKeys.has(key) && rulesByUrl.get(url.uri)?.size === 1) {
        if (!mainUrls.some(kept => matchesUrl(url, kept.record))) {
          skipped.push({
            url: { uri: url.uri, match: url.match, records: [url.record], sources: new Set([source]), warnings: [] },
            reason: "URL properties differ. This login stays active.",
          });
        }
        continue;
      }
      const existing = byUrlAndRule.get(key);

      if (existing) {
        existing.sources.add(source);
        existing.records.push(url.record);
      } else {
        byUrlAndRule.set(key, {
          uri: url.uri,
          match: url.match,
          sources: new Set([source]),
          records: [url.record],
          warnings: [],
        });
      }
    }
    return byUrlAndRule.values();
  }

  const urlsToAdd: JoinUrl[] = [];
  function reviewUrl(url: JoinUrl) {
    const contributors = [...url.sources];
    if ((rulesByUrl.get(url.uri)?.size ?? 0) > 1) {
      const reason = "Conflicting URL match detection rules";
      for (const source of contributors) {
        if (!source.warnings.includes(reason)) source.warnings.push(reason);
      }
      skipped.push({ url, reason });
      return;
    }
    const reason = contributors.find(source => source.transferBlock)?.transferBlock;
    if (reason) {
      skipped.push({ url, reason });
      return;
    }
    if (!url.records.every(record => compatibleRecords(url.records[0], record))) {
      skipped.push({ url, reason: "Conflicting additional URL properties" });
      return;
    }
    const warnings = new Set(contributors.flatMap(source => source.urlWarnings));
    const scopeWarning = getUrlScopeWarning(url, mainScopes);
    if (scopeWarning) warnings.add(scopeWarning);

    url.warnings = [...warnings];
    urlsToAdd.push(url);
  }

  for (const url of groupUrls()) reviewUrl(url);

  return {
    main: mainEntry,
    urlsToAdd,
    skipped,
    sources,
    ignored: [...remaining.values()],
  };
}

export function matchesUrl(url: JoinUri, record: VaultUri) {
  return record.uri === url.uri && (record.match ?? null) === url.match && compatibleRecords(record, url.record);
}

// Account for every complete source URL before suggesting removal.
export function removalReasons(source: JoinSource, finalUrls: VaultUri[]) {
  const reasons = [...source.warnings];
  const preserved = getUrls(source.entry.item).every(url => finalUrls.some(final => matchesUrl(url, final)));
  if (!preserved) reasons.push("Not all URL records have been preserved");
  return reasons;
}
