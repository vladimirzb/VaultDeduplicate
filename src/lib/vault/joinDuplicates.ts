import { parseItemDate, type VaultItem, type VaultUri } from "../openInBitwarden.ts";

import { compatibleRecords, recordIdentity, unmergedFields } from "./additionalData.ts";
import {
  getNormalizedDomain,
  getTotpStatus,
  isActiveLogin,
  parseHttpUrl,
  type DuplicateEntry,
  type DuplicateGroup,
} from "./findDuplicates.ts";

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

export const extraFieldsWarning = "Extra fields won’t transfer";
export const expandedAutofillWarning = "Expands where this login can autofill";
export const passkeyWarning = "Contains passkeys";
export const backupPrefix = { passkey: "Passkey backup · ", totp: "TOTP backup · " };

// Generated backup IDs are the first 13 characters of a random UUID.
export function backupKind(field: { type?: number | null; name?: string | null }) {
  if (field.type !== 1 || !field.name) return;
  const kind = field.name.startsWith(backupPrefix.totp) ? "totp"
    : field.name.startsWith(backupPrefix.passkey) ? "passkey" : undefined;
  if (kind && /^[0-9a-f]{8}-[0-9a-f]{4}$/.test(field.name.slice(backupPrefix[kind].length))) return kind;
}

export type JoinSource = {
  entry: DuplicateEntry;
  credentialsMatch: boolean;
  unmergedFields: ReturnType<typeof unmergedFields>;
  detailDifference?: string;
  differingFields: number;
  totp: "copy" | "identical" | "conflict" | "restricted" | null;
  passkeys: "copy" | "restricted" | null;
  information: string[];
  warnings: string[];
  urlWarnings: string[];
  transferBlock?: string;
};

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

export function getRevision(entry: DuplicateEntry): string | null {
  return parseItemDate(entry.item.revisionDate);
}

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
export function getMatchType(
  match: number | null
): string {
  switch (match) {
    case null:
      return "Default";
    case 0:
      return "Base domain";
    case 1:
      return "Host";
    case 2:
      return "Starts with";
    case 3:
      return "Exact";
    case 4:
      return "Regular expression";
    case 5:
      return "Never";
    default:
      return "Unknown";
  }
}

// Preserve original URLs and match detection rules.
export function getUrls(item: VaultItem): JoinUri[] {
  const uris = item.login?.uris;

  if (!Array.isArray(uris)) {
    return [];
  }

  const result: JoinUri[] = [];

  uris.forEach((entry, index) => {
    if (
      typeof entry?.uri !== "string" ||
      !entry.uri.trim()
    ) {
      return;
    }

    const match = entry.match ?? null;

    if (
      match !== null &&
      (!Number.isInteger(match) || match < 0 || match > 5)
    ) {
      return;
    }

    result.push({
      record: entry,
      index,
      uri: entry.uri,
      match,
    });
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
    (match !== 0 && match !== 1 && match !== 3) ||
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
    if (main.match === 0) {
      return main.domain === target.domain;
    }
    return main.match === 1 && target.match !== 0 && main.origin === target.origin;
  });

  return covered ? null : expandedAutofillWarning;
}

// Treat absent and empty values equally.
export function normalizeValue(value: unknown): unknown {
  if (
    value === undefined ||
    value === null ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  ) {
    return null;
  }

  return value;
}

function areDifferent(a: unknown, b: unknown): boolean {
  return (
    JSON.stringify(normalizeValue(a)) !==
    JSON.stringify(normalizeValue(b))
  );
}

// Separate informational, removal and URL security warnings.
function getWarnings(
  mainEntry: DuplicateEntry,
  sourceEntry: DuplicateEntry
): JoinSource {
  const main = mainEntry.item;
  const source = sourceEntry.item;

  const information: string[] = [];
  const warnings: string[] = [];
  const urlWarnings: string[] = [];

  // Security differences affect both transfers and removal.
  function addSecurityWarning(message: string) {
    warnings.push(message);
    urlWarnings.push(message);
  }

  const missingUsername = !main.login?.username?.trim() || !source.login?.username?.trim();
  const differentUsername = missingUsername || main.login?.username !== source.login?.username;
  if (differentUsername) {
    addSecurityWarning(missingUsername ? "Username comparison unavailable" : "Different username");
  }

  const mainPassword = main.login?.password;
  const sourcePassword = source.login?.password;

  const comparable = typeof mainPassword === "string" && mainPassword !== "" &&
    typeof sourcePassword === "string" && sourcePassword !== "";
  if (!comparable) {
    addSecurityWarning("Password comparison unavailable");
  } else if (mainPassword !== sourcePassword) {
    addSecurityWarning("Different password");
  }

  const differentAccess =
    areDifferent(main.organizationId, source.organizationId) ||
    areDifferent(main.collectionIds, source.collectionIds);

  // Website approval never authorizes moving keys across access boundaries.
  const differentReprompt = areDifferent(main.reprompt, source.reprompt);
  if (differentReprompt) addSecurityWarning("Different password reprompt settings");
  const restrictKeys = differentAccess || differentReprompt || differentUsername;
  let totp: JoinSource["totp"] = null;
  const sourceTotp = getTotpStatus(source.login?.totp);
  if (sourceTotp !== "absent") {
    if (restrictKeys || sourceTotp === "invalid") totp = "restricted";
    else if (getTotpStatus(main.login?.totp) === "absent") totp = "copy";
    else totp = main.login?.totp === source.login?.totp ? "identical" : "conflict";

    urlWarnings.push(totp === "conflict" ? "Different TOTP configuration" : "Contains TOTP");
  }

  let passkeys: JoinSource["passkeys"] = null;
  if (source.login?.fido2Credentials?.length) {
    passkeys = restrictKeys ? "restricted" : "copy";
    addSecurityWarning(passkeyWarning);
  }

  // These differences affect removal, not URL transfer.
  const notesDiffer = areDifferent(main.notes, source.notes);
  const fieldsDiffer = recordIdentity(main.fields ?? []) !== recordIdentity(source.fields ?? []);
  const detailDifference = notesDiffer && fieldsDiffer ? "Notes and custom fields differ"
    : notesDiffer ? "Notes differ" : fieldsDiffer ? "Custom fields differ" : undefined;
  if (detailDifference) warnings.push(detailDifference);

  if (
    areDifferent(
      main.passwordHistory,
      source.passwordHistory
    )
  ) {
    warnings.push("Different password history");
  }

  if (differentAccess) {
    addSecurityWarning(
      "Different organization or collections"
    );
  }

  if (normalizeValue(source.attachments) !== null) {
    warnings.push("Contains attachments");
  }

  const fields = unmergedFields(main, source);
  if (fields.length) warnings.push(extraFieldsWarning);

  // Folder and favorite differences are informational.
  if (areDifferent(main.folderId, source.folderId)) {
    information.push("Different folder");
  }

  if (
    areDifferent(
      main.favorite ?? false,
      source.favorite ?? false
    )
  ) {
    information.push("Different favorite status");
  }

  // A missing date cannot establish that the source is older.
  const mainRevision = getRevision(mainEntry);
  const sourceRevision = getRevision(sourceEntry);

  if (mainRevision === null || sourceRevision === null) {
    warnings.push("Cannot compare modification dates");
  } else if (sourceRevision > mainRevision) {
    warnings.push("Source item was modified more recently");
  }

  return {
    entry: sourceEntry,
    credentialsMatch: comparable && mainPassword === sourcePassword && !restrictKeys,
    unmergedFields: fields,
    detailDifference,
    differingFields: fieldsDiffer ? source.fields?.length ?? 0 : 0,
    totp,
    passkeys,
    information,
    warnings,
    urlWarnings,
  };
}

// Generate instructions without modifying the imported vault.
export function generateJoinPlan(
  group: DuplicateGroup,
  mainIndex: number,
  selections: JoinSelection[],
  mode: "manual" | "automatic" = "manual"
): JoinPlan {
  if (group.entries.some(entry => !isActiveLogin(entry.item))) {
    throw new Error("Only active logins can be joined.");
  }
  const remaining = new Map(group.entries.map(entry => [entry.index, entry]));
  const kept = remaining.get(mainIndex);

  if (!kept) {
    throw new Error("Select a main item");
  }
  remaining.delete(mainIndex);

  // A local join never updates the main login in Bitwarden.
  const mainEntry = mode === "manual" && kept.original !== kept.item
    ? { ...kept, item: kept.original, totpStatus: getTotpStatus(kept.original.login?.totp),
        totpLabel: kept.original.login?.totp ? kept.totpLabel : "None",
        hasPasskey: !!kept.original.login?.fido2Credentials?.length }
    : kept;

  if (selections.length === 0) {
    throw new Error("Select at least one item to join");
  }

  const mainRecords = mainEntry.item.login?.uris ?? [];
  if (!Array.isArray(mainRecords)) {
    throw new Error("The main item contains invalid URL records");
  }
  const mainUrls = getUrls(mainEntry.item);
  const mainScopes = mainUrls.flatMap((uri) => {
    const scope = getWebScope(uri);
    return scope ? [scope] : [];
  });

  const existingKeys = new Set(mainUrls.map(getUrlKey));
  const sources: JoinSource[] = [];
  const skipped: JoinPlan["skipped"] = [];

  const proposals: {
    url: JoinUri;
    source: JoinSource;
  }[] = [];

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
    if (areDifferent(mainEntry.item.login?.httpAuthenticationEnabled, sourceEntry.item.login?.httpAuthenticationEnabled)) {
      source.credentialsMatch = false;
      source.transferBlock = "Different HTTP authentication settings. Keep the URL rules separate.";
    } else if (mode === "manual" && sourceEntry.original !== sourceEntry.item) {
      source.transferBlock = "This source has local changes. Undo them or open a fresh Bitwarden export.";
    }
    if (source.transferBlock) source.warnings.push(source.transferBlock);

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

  // Even an unsupported rule on the kept login can conflict with a selected URL.
  const rulesByUrl = new Map<string, Set<number | null>>();
  for (const record of [...mainRecords, ...proposals.map(({ url }) => url)]) {
    if (!record?.uri) continue;
    const rules = rulesByUrl.get(record.uri) ?? new Set<number | null>();
    rules.add(record.match ?? null);
    rulesByUrl.set(record.uri, rules);
  }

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

  const urlsToAdd: JoinUrl[] = [];
  for (const url of byUrlAndRule.values()) {
    const contributors = [...url.sources];
    if ((rulesByUrl.get(url.uri)?.size ?? 0) > 1) {
      const reason = "Conflicting URL match detection rules";
      for (const source of contributors) {
        if (!source.warnings.includes(reason)) source.warnings.push(reason);
      }
      skipped.push({ url, reason });
      continue;
    }
    const reason = contributors.find(source => source.transferBlock)?.transferBlock;
    if (reason) {
      skipped.push({ url, reason });
      continue;
    }
    if (mode === "automatic" && !url.records.every(record => compatibleRecords(url.records[0], record))) {
      skipped.push({ url, reason: "Conflicting additional URL properties" });
      continue;
    }
    const warnings = new Set(contributors.flatMap(source => source.urlWarnings));
    const scopeWarning = getUrlScopeWarning(url, mainScopes);
    if (scopeWarning) warnings.add(scopeWarning);

    url.warnings = [...warnings];
    urlsToAdd.push(url);
  }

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

// Both join modes must account for every complete source URL before suggesting removal.
export function removalReasons(source: JoinSource, finalUrls: VaultUri[]) {
  const reasons = [...source.warnings];
  const preserved = getUrls(source.entry.item).every(url => finalUrls.some(final => matchesUrl(url, final)));
  if (!preserved) reasons.push("Not all URL records have been preserved");
  return reasons;
}

// Manual instructions must never suggest removing a source with an unverified URL.
export function prepareManualReview(plan: JoinPlan, verified: ReadonlySet<string>, excluded?: ReadonlySet<string>) {
  const urls: JoinUrl[] = [];
  const skipped = [...plan.skipped];
  for (const url of plan.urlsToAdd) {
    const reason = urlOmission(url, verified, excluded);
    if (reason) skipped.push({ url, reason });
    else urls.push(url);
  }
  // A manual transfer only copies the address and its match rule.
  const finalUrls = [
    ...getUrls(plan.main.item).map(url => url.record),
    ...urls.map(({ uri, match }) => ({ uri, match })),
  ];
  const retained: { source: JoinSource; reasons: string[] }[] = [];
  const candidates: JoinSource[] = [];
  for (const source of plan.sources) {
    const reasons = removalReasons(source, finalUrls);
    if (!plan.main.uniqueId || !source.entry.uniqueId) {
      reasons.push("Missing, invalid or duplicate item ID. Verify the entries in Bitwarden.");
    }
    if (source.totp) reasons.push("Contains TOTP");
    if (reasons.length) retained.push({ source, reasons });
    else candidates.push(source);
  }
  return { urls, skipped, retained, candidates };
}
