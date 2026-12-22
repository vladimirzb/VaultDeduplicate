import type { VaultItem, VaultUri } from "@/lib/openInBitwarden";

import { compatibleRecords, hasMissingData } from "./additionalData";
import {
  getNormalizedDomain,
  parseHttpUrl,
  type DuplicateEntry,
  type DuplicateGroup,
} from "./findDuplicates";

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

export type JoinSource = {
  entry: DuplicateEntry;
  totp: "copy" | "identical" | "conflict" | "restricted" | null;
  information: string[];
  warnings: string[];
  urlWarnings: string[];
};

export type JoinUrl = {
  uri: string;
  match: number | null;
  sourceIndexes: number[];
  warnings: string[];
  requiresReview: boolean;
};

export type JoinPlan = {
  main: DuplicateEntry;
  urlsToAdd: JoinUrl[];
  sources: JoinSource[];
  ignored: DuplicateEntry[];
};

export function parseItemDate(value: unknown): number | null {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  const date = Date.parse(value);

  return Number.isFinite(date) ? date : null;
}

// Date.parse normalizes timezone offsets but truncates Bitwarden's sub-millisecond digits.
// Use a fixed UTC prefix and keep the remaining digits for ordering and ties.
export function getRevision(entry: DuplicateEntry): string | null {
  const value = entry.item.revisionDate;
  const time = parseItemDate(value);
  if (time === null || !value) return null;
  const digits = value.trim().match(/\.(\d+)(?:Z|[+-]\d{2}:?\d{2})?$/i)?.[1] ?? "";
  return new Date(time).toISOString().slice(0, -1) + digits.slice(3).replace(/0+$/, "");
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
  const revision = getRevision(entry);
  if (revision === null) return "Unknown";

  const time = new Date(revision + "Z");
  const fraction = revision.split(".")[1].replace(/0+$/, "");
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
    return "This URL or match rule needs verification before transfer";
  }

  const covered = mainScopes.some((main) => {
    if (main.match === 0) {
      return main.domain === target.domain;
    }
    return main.match === 1 && target.match !== 0 && main.origin === target.origin;
  });

  return covered ? null : "This URL extends the main item's established match scope";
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

  if (
    areDifferent(
      main.login?.username,
      source.login?.username
    )
  ) {
    addSecurityWarning("Different username");
  }

  const mainPassword = main.login?.password;
  const sourcePassword = source.login?.password;

  if (
    typeof mainPassword !== "string" ||
    typeof sourcePassword !== "string" ||
    mainPassword === "" ||
    sourcePassword === ""
  ) {
    addSecurityWarning(
      "Password comparison unavailable"
    );
  } else if (mainPassword !== sourcePassword) {
    addSecurityWarning("Different password");
  }

  const differentAccess =
    areDifferent(main.organizationId, source.organizationId) ||
    areDifferent(main.collectionIds, source.collectionIds);

  // Approval to use a website never authorizes copying a TOTP secret.
  let totp: JoinSource["totp"] = null;
  if (normalizeValue(source.login?.totp) !== null) {
    if (differentAccess || !source.login?.totp?.trim()) totp = "restricted";
    else if (normalizeValue(main.login?.totp) === null) totp = "copy";
    else totp = main.login?.totp === source.login.totp ? "identical" : "conflict";

    urlWarnings.push(totp === "conflict" ? "Different TOTP configuration" : "Contains TOTP");
  }

  if (
    normalizeValue(source.login?.fido2Credentials) !== null
  ) {
    addSecurityWarning("Contains passkeys");
  }

  // These differences affect removal, not URL transfer.
  if (areDifferent(main.notes, source.notes)) {
    warnings.push("Different notes");
  }

  if (areDifferent(main.fields, source.fields)) {
    warnings.push("Different custom fields");
  }

  if (
    areDifferent(
      main.passwordHistory,
      source.passwordHistory
    )
  ) {
    warnings.push("Different password history");
  }

  if (areDifferent(main.reprompt, source.reprompt)) {
    warnings.push(
      "Different password reprompt settings"
    );
  }

  if (differentAccess) {
    addSecurityWarning(
      "Different organization or collections"
    );
  }

  if (normalizeValue(source.attachments) !== null) {
    warnings.push("Contains attachments");
  }

  if (hasMissingData(main, source)) {
    warnings.push("Contains additional data not covered by the join");
  }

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

  // Protect newer items from accidental removal.
  const mainRevision = getRevision(mainEntry);
  const sourceRevision = getRevision(sourceEntry);

  if (
    mainRevision !== null &&
    sourceRevision !== null &&
    sourceRevision > mainRevision
  ) {
    warnings.push(
      "Source item was modified more recently"
    );
  }

  return {
    entry: sourceEntry,
    totp,
    information,
    warnings,
    urlWarnings,
  };
}

// Generate instructions without modifying the imported vault.
export function generateJoinPlan(
  group: DuplicateGroup,
  mainIndex: number,
  selections: JoinSelection[]
): JoinPlan {
  const mainEntry = group.entries.find((entry) => {
    return entry.index === mainIndex;
  });

  if (!mainEntry) {
    throw new Error("Select a main item");
  }

  if (selections.length === 0) {
    throw new Error("Select at least one item to join");
  }

  const mainUrls = getUrls(mainEntry.item);
  const mainScopes = mainUrls.flatMap((uri) => {
    const scope = getWebScope(uri);
    return scope ? [scope] : [];
  });

  const existingKeys = new Set(
    mainUrls.map(getUrlKey)
  );

  const selectedIndexes = new Set<number>();
  const sources: JoinSource[] = [];

  const proposals: {
    url: JoinUri;
    source: JoinSource;
  }[] = [];

  // Process explicitly selected items only.
  for (const selection of selections) {
    const sourceEntry = group.entries.find((entry) => {
      return entry.index === selection.entryIndex;
    });

    if (
      !sourceEntry ||
      sourceEntry.index === mainEntry.index ||
      selectedIndexes.has(sourceEntry.index)
    ) {
      throw new Error("Invalid join selection");
    }

    selectedIndexes.add(sourceEntry.index);

    const sourceUrls = getUrls(sourceEntry.item);
    const urlIndexes = new Set(selection.uriIndexes);

    const selectedUrls = sourceUrls.filter((url) => {
      return urlIndexes.has(url.index);
    });

    if (selectedUrls.length !== urlIndexes.size) {
      throw new Error("Invalid URL selection");
    }

    const source = getWarnings(
      mainEntry,
      sourceEntry
    );

    // Warn if removing an item would discard unselected URLs.
    const omittedUrls = sourceUrls.filter((url) => {
      return (
        !urlIndexes.has(url.index) &&
        !existingKeys.has(getUrlKey(url))
      );
    });

    if (omittedUrls.length > 0) {
      source.warnings.push(
        "Some URLs will not be transferred"
      );
    }

    const originalUris = sourceEntry.item.login?.uris;

    // Protect items containing unsupported URL records.
    if (
      (originalUris != null &&
        !Array.isArray(originalUris)) ||
      (Array.isArray(originalUris) &&
        originalUris.length !== sourceUrls.length)
    ) {
      source.warnings.push(
        "Contains unsupported URL records"
      );
    }

    sources.push(source);

    for (const url of selectedUrls) {
      proposals.push({ url, source });
    }
  }

  // Identify identical URLs with conflicting match rules.
  const rulesByUrl = new Map<
    string,
    Set<number | null>
  >();

  for (const url of [
    ...mainUrls,
    ...proposals.map((proposal) => proposal.url),
  ]) {
    let rules = rulesByUrl.get(url.uri);

    if (!rules) {
      rules = new Set();
      rulesByUrl.set(url.uri, rules);
    }

    rules.add(url.match);
  }

  const newUrls = new Map<string, JoinUrl>();

  for (const { url, source } of proposals) {
    const rules = rulesByUrl.get(url.uri);

    // Conflicting rules must be resolved manually.
    if (rules && rules.size > 1) {
      const warning =
        "Conflicting URL match detection rules";

      if (!source.warnings.includes(warning)) {
        source.warnings.push(warning);
      }

      continue;
    }

    const key = getUrlKey(url);

    // Do not add URLs already present in the main item.
    if (existingKeys.has(key)) {
      continue;
    }

    const existing = newUrls.get(key);

    if (existing) {
      if (
        !existing.sourceIndexes.includes(
          source.entry.index
        )
      ) {
        existing.sourceIndexes.push(
          source.entry.index
        );
      }
    } else {
      newUrls.set(key, {
        uri: url.uri,
        match: url.match,
        sourceIndexes: [source.entry.index],
        warnings: [],
        requiresReview: false,
      });
    }
  }

  const urlsToAdd = Array.from(newUrls.values());

  // Scope warnings apply to the destination alone. Source removal has its own checks.
  for (const url of urlsToAdd) {
    const warnings = new Set(
      sources
        .filter((source) => url.sourceIndexes.includes(source.entry.index))
        .flatMap((source) => source.urlWarnings)
    );
    const scopeWarning = getUrlScopeWarning(url, mainScopes);
    if (scopeWarning) warnings.add(scopeWarning);

    url.warnings = [...warnings];
    url.requiresReview = url.warnings.length > 0;
  }

  return {
    main: mainEntry,
    urlsToAdd,
    sources,

    ignored: group.entries.filter((entry) => {
      return (
        entry.index !== mainEntry.index &&
        !selectedIndexes.has(entry.index)
      );
    }),
  };
}

// Both join modes must account for every complete source URL before suggesting removal.
export function removalReasons(source: JoinSource, finalUrls: VaultUri[]) {
  const reasons = [...source.warnings];
  const preserved = getUrls(source.entry.item).every(url => finalUrls.some(final =>
    final.uri === url.uri && (final.match ?? null) === url.match && compatibleRecords(final, url.record)
  ));
  if (!preserved) reasons.push("Not all URL records have been preserved");
  return reasons;
}

// Manual instructions must never suggest removing a source with an unverified URL.
export function prepareManualReview(plan: JoinPlan, verified: ReadonlySet<string>) {
  const urls: JoinUrl[] = [];
  const pending: JoinUrl[] = [];
  for (const url of plan.urlsToAdd) {
    if (url.requiresReview && !verified.has(getUrlKey(url))) pending.push(url);
    else urls.push(url);
  }
  // A manual transfer only copies the address and its match rule.
  const finalUrls = [
    ...getUrls(plan.main.item).map(url => url.record),
    ...urls.map(({ uri, match }) => ({ uri, match })),
  ];
  const blocked = new Set(pending.flatMap(url => url.sourceIndexes));
  const retained: { source: JoinSource; reasons: string[] }[] = [];
  const candidates: JoinSource[] = [];
  for (const source of plan.sources) {
    const reasons = blocked.has(source.entry.index)
      ? [...source.warnings, "A selected URL still requires verification"]
      : removalReasons(source, finalUrls);
    if (source.totp) reasons.push("Contains TOTP");
    if (reasons.length) retained.push({ source, reasons });
    else candidates.push(source);
  }
  return {
    urls,
    skipped: pending.map(url => ({ url, reason: "URL requires verification" })),
    retained, candidates,
  };
}
