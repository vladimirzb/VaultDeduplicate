import { useMemo, useState } from "react";

import {
  Info,
} from "lucide-react";

import { useJsonImported } from "@/context/jsonImportedContext";
import type { DecryptedVault } from "@/lib/openInBitwarden";

import { matchesSearch } from "@/lib/vault/searchVault";

import {
  findDuplicates,
  parseHttpUrl,
  type DuplicateGroup,
} from "@/lib/vault/findDuplicates";

import {
  getRevision,
  getRecentItems,
  formatRevision,
  normalizeValue,
  parseItemDate,
} from "@/lib/vault/joinDuplicates";


import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { SearchInput } from "@/components/ui/input";

import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  CardFooter,
} from "@/components/ui/card";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

import {
  ScrollArea,
  ScrollBar,
} from "@/components/ui/scroll-area";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import {
  Table,
  TableBody,
  TableCell,
  TableRow,
} from "@/components/ui/table";
import JoinDuplicatesDialog, {
  ItemBadges,
  OpenInBitwardenButton,
} from "@/components/dialogs/JoinDuplicatesDialog";

type ComparisonRow = {
  name: string;
  values: string[];
  different: boolean;
};

type SortOrder = "desc" | "asc" | "name";

type ComparisonState = {
  vault: DecryptedVault | null;
  version: number;
  visibleDetails: Set<number>;
};

const sortOptions = [
  { value: "desc", label: "Most duplicates first" },
  { value: "asc", label: "Fewest duplicates first" },
  { value: "name", label: "Name (A–Z)" },
];

const passwordLabels = {
  match: "Passwords match",
  different: "Passwords differ",
  unknown: "Password comparison unavailable",
};

function showValue(value: unknown): string {
  if (value === null) {
    return "—";
  }

  if (typeof value === "string") {
    return value;
  }

  return JSON.stringify(value, null, 2) ?? "—";
}

// Compare values and assign labels to sensitive variants.
function createRow(
  name: string,
  values: unknown[],
  format: (value: unknown) => string = showValue,
  useVariants = false
): ComparisonRow {
  const normalized = values.map(normalizeValue);

  const keys = normalized.map((value) => {
    return JSON.stringify(value) ?? "null";
  });

  const variants = new Map<string, number>();

  const texts = normalized.map((value, index) => {
    if (value === null) {
      return "—";
    }

    const text = format(value);

    if (!useVariants) {
      return text;
    }

    const key = keys[index];

    if (!variants.has(key)) {
      variants.set(key, variants.size + 1);
    }

    return `${text} ${variants.get(key)}`;
  });

  return {
    name,
    values: texts,
    different: new Set(keys).size > 1,
  };
}

// Display hostnames without exposing URL parameters.
function getDomains(value: unknown): string {
  if (!Array.isArray(value)) {
    return "—";
  }

  const domains = new Set<string>();

  for (const entry of value) {
    const url = parseHttpUrl(entry?.uri);
    if (url) {
      domains.add(url.hostname);
    }
  }

  return Array.from(domains).join("\n") || "—";
}

function getCount(value: unknown): string {
  return Array.isArray(value)
    ? `${value.length} entries`
    : "—";
}

function getDate(value: unknown): string {
  const timestamp = parseItemDate(value);

  return timestamp === null
    ? "—"
    : new Date(timestamp).toLocaleDateString();
}

// Generate aligned comparison rows.
function getRows(
  group: DuplicateGroup,
  showDetails: boolean
): ComparisonRow[] {
  const items = group.entries.map((entry) => entry.item);

  const revisionRow = createRow(
    "Last modified",
    group.entries.map(getRevision)
  );

  revisionRow.values =
    group.entries.map(formatRevision);

  return [
    createRow(
      "Username",
      items.map((item) => item.login?.username)
    ),

    createRow(
      "URLs",
      items.map((item) => item.login?.uris),
      showDetails ? showValue : getDomains
    ),

    createRow(
      "Password",
      items.map((item) => item.login?.password),
      showDetails ? showValue : () => "Password",
      !showDetails
    ),

    createRow(
      "TOTP",
      group.entries.map((entry) => {
        return entry.hasTotp
          ? entry.item.login?.totp
          : null;
      }),
      () => "Configured",
      true
    ),

    createRow(
      "Passkeys",
      items.map((item) => {
        const credentials = item.login?.fido2Credentials;

        return Array.isArray(credentials)
          ? credentials.length
          : 0;
      }),
      (value) => {
        return value === 0
          ? "None"
          : `${value} passkeys`;
      }
    ),

    createRow(
      "Notes",
      items.map((item) => item.notes),
      showDetails ? showValue : () => "Present",
      !showDetails
    ),

    createRow(
      "Custom fields",
      items.map((item) => item.fields),
      showDetails ? showValue : getCount,
      !showDetails
    ),

    createRow(
      "Password history",
      items.map((item) => item.passwordHistory),
      showDetails ? showValue : getCount,
      !showDetails
    ),

    createRow(
      "Favorite",
      items.map((item) => item.favorite ?? false),
      (value) => {
        return value ? "Yes" : "No";
      }
    ),

    createRow(
      "Created",
      items.map((item) => item.creationDate),
      getDate
    ),

    revisionRow,
  ];
}

function getReason(group: DuplicateGroup): string {
  const similar = group.matches
    .filter((match) => {
      return match.domain.type === "similar-domain";
    })
    .map((match) => match.domain.commonText);

  return similar.length === 0
    ? "Same domain"
    : `Similar domains · ${[...new Set(similar)].join(", ")}`;
}

// Sort groups without modifying the original array.
function sortGroups(
  groups: DuplicateGroup[],
  sortOrder: SortOrder
): DuplicateGroup[] {
  return [...groups].sort((a, b) => {
    const nameA = a.entries[0]?.item.name ?? "";
    const nameB = b.entries[0]?.item.name ?? "";

    const nameOrder = nameA.localeCompare(nameB);

    switch (sortOrder) {
      case "desc":
        return (
          b.entries.length -
          a.entries.length ||
          nameOrder
        );

      case "asc":
        return (
          a.entries.length -
          b.entries.length ||
          nameOrder
        );

      case "name":
        return nameOrder;
    }
  });
}

// Accordion panels only mount their comparison cards when opened.
function ComparisonCards({ group, showDetails }: { group: DuplicateGroup; showDetails: boolean }) {
  const rows = getRows(group, showDetails);
  const recentItems = getRecentItems(group);
  return (
    <ScrollArea className="w-full min-w-0">
      <div className="flex w-max items-stretch gap-3 pb-4">
        {group.entries.map((entry, position) => {
          const isRecent =
            recentItems.has(entry.index);

          return (
            <Card
              key={entry.index}
              className={`w-72 shrink-0 gap-2 py-3 ${
                isRecent
                  ? "border-green-500/50"
                  : ""
              }`}
            >
              <CardHeader className="px-3">
                <div className="flex h-20 flex-col gap-1">
                  <CardTitle
                    className="truncate text-sm"
                    title={entry.item.name}
                  >
                    {entry.item.name}
                  </CardTitle>

                  <ItemBadges entry={entry} isRecent={isRecent} />
                </div>
              </CardHeader>

              <CardContent className="px-0">
                <Table className="table-fixed">
                  <TableBody>
                    {rows.map((row) => {
                      const recentRevision =
                        row.name === "Last modified" &&
                        isRecent;

                      return (
                        <TableRow
                          key={row.name}
                          className={
                            recentRevision
                              ? "bg-green-500/10 hover:bg-green-500/15"
                              : row.different
                                ? "bg-amber-500/10 hover:bg-amber-500/15"
                                : ""
                          }
                        >
                          <TableCell className="p-2">
                            <div className="flex h-16 flex-col gap-1">
                              <span className="text-xs text-muted-foreground">
                                {row.name}
                              </span>

                              <div
                                className={`min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-all text-sm ${
                                  recentRevision
                                    ? "font-medium text-green-600 dark:text-green-400"
                                    : ""
                                }`}
                              >
                                {row.values[position]}
                              </div>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>

              <CardFooter className="mt-auto px-3">
                <OpenInBitwardenButton itemId={entry.item.id} className="w-full" />
              </CardFooter>
            </Card>
          );
        })}
      </div>

      <ScrollBar orientation="horizontal" />
    </ScrollArea>
  );
}

export default function DuplicatesPage() {
  const {
    decryptedVault,
    hasChanges,
    changeCount,
    removedItemCount,
  } = useJsonImported();

  const [sortOrder, setSortOrder] =
    useState<SortOrder>("desc");

  const [search, setSearch] =
    useState("");

  // Comparison state belongs to a specific vault snapshot.
  const [comparisonState, setComparisonState] =
    useState<ComparisonState>(() => {
      return {
        vault: decryptedVault,
        version: 0,
        visibleDetails: new Set(),
      };
    });

  // Reset sensitive UI state whenever the working vault changes.
  if (comparisonState.vault !== decryptedVault) {
    setComparisonState({
      vault: decryptedVault,
      version: comparisonState.version + 1,
      visibleDetails: new Set(),
    });
  }

  // Recalculate duplicates only when the vault changes.
  const groups = useMemo(() => {
    return decryptedVault
      ? findDuplicates(decryptedVault)
      : [];
  }, [decryptedVault]);

  // Sort without repeating duplicate detection.
  const sortedGroups = useMemo(() => {
    return sortGroups(groups, sortOrder);
  }, [groups, sortOrder]);

  // Preserve complete duplicate groups when searching.
  const filteredGroups = useMemo(() => {
    return sortedGroups.filter((group) => {
      return group.entries.some((entry) => {
        return matchesSearch(entry.item, search);
      });
    });
  }, [sortedGroups, search]);

  function changeSortOrder(value: unknown) {
    if (
      value === "desc" ||
      value === "asc" ||
      value === "name"
    ) {
      setSortOrder(value);
    }
  }

  function clearSearch() {
    setSearch("");
  }

  function toggleDetails(id: number) {
    setComparisonState((previous) => {
      if (previous.vault !== decryptedVault) {
        return previous;
      }

      const details = new Set(
        previous.visibleDetails
      );

      if (details.has(id)) {
        details.delete(id);
      } else {
        details.add(id);
      }

      return {
        ...previous,
        visibleDetails: details,
      };
    });
  }

  // Statistics represent the current working vault.
  const totalItems =
    decryptedVault?.items.length ?? 0;

  const totalDuplicates = groups.reduce((total, group) => {
    return total + group.entries.length - 1;
  }, 0);

  const totalWithoutDuplicates =
    totalItems - totalDuplicates;

  const reductionPercentage =
    totalItems > 0
      ? (totalDuplicates / totalItems) * 100
      : 0;

  if (!decryptedVault) {
    return null;
  }

  return (
    <section className="min-w-0 space-y-4">

      {/* Local modifications notice */}
      {hasChanges && (
        <div className="flex items-start gap-3 rounded-lg border border-blue-500/30 bg-blue-500/5 p-3">
          <Info className="mt-0.5 size-4 shrink-0 text-blue-500" />

          <div className="space-y-1">
            <p className="text-sm font-medium text-blue-600 dark:text-blue-400">
              Viewing modified vault
            </p>

            <p className="text-xs text-muted-foreground">
              {changeCount} local{" "}
              {changeCount === 1 ? "change" : "changes"}
              {" · "}
              {removedItemCount} items removed.
              Your original JSON and online Bitwarden vault
              remain unchanged.
            </p>
          </div>
        </div>
      )}

      {/* Working vault statistics */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card className="gap-2">
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Total items
            </CardTitle>
          </CardHeader>

          <CardContent>
            <span className="text-3xl font-semibold tabular-nums">
              {totalItems}
            </span>
          </CardContent>
        </Card>

        <Card className="gap-2">
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Potential duplicates
            </CardTitle>
          </CardHeader>

          <CardContent>
            <span className="text-3xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
              {totalDuplicates}
            </span>
          </CardContent>
        </Card>

        <Card className="gap-2">
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Estimated remaining
            </CardTitle>
          </CardHeader>

          <CardContent>
            <div className="text-3xl font-semibold tabular-nums">
              {totalWithoutDuplicates}
            </div>

            <p className="mt-1 text-xs text-green-600 dark:text-green-400">
              {reductionPercentage.toFixed(1)}%
              potential further reduction
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Search and sorting */}
      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          className="min-w-48 flex-1"
          label="Search duplicates"
          placeholder="Search duplicates..."
          value={search}
          onChange={setSearch}
        />

        <Select
          items={sortOptions}
          value={sortOrder}
          onValueChange={changeSortOrder}
        >
          <SelectTrigger
            className="w-48"
            aria-label="Sort duplicate groups"
          >
            <SelectValue />
          </SelectTrigger>

          <SelectContent>
            {sortOptions.map((option) => {
              return (
                <SelectItem
                  key={option.value}
                  value={option.value}
                >
                  {option.label}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      </div>

      {/* Results counter */}
      <h2 className="text-sm font-medium text-muted-foreground">
        {search.trim()
          ? `${filteredGroups.length} of ${groups.length} duplicate groups`
          : `${groups.length} duplicate groups`}
      </h2>

      {/* Empty results */}
      {filteredGroups.length === 0 && (
        <div className="flex flex-col items-center gap-3 py-8">
          <p className="text-center text-muted-foreground">
            {search.trim()
              ? "No matching duplicate groups."
              : "No potential duplicates found."}
          </p>

          {search.trim() && (
            <Button
              variant="outline"
              size="sm"
              onClick={clearSearch}
            >
              Clear search
            </Button>
          )}
        </div>
      )}

      {/* Reset accordions and dialogs when the vault changes. */}
      <Accordion
        key={comparisonState.version}
        multiple
        className="space-y-2"
      >
        {filteredGroups.map((group) => {
          const showDetails =
            comparisonState.visibleDetails.has(group.id);

          return (
            <AccordionItem
              key={group.id}
              value={String(group.id)}
              className="min-w-0 overflow-hidden rounded-lg border bg-card px-4"
            >
              <AccordionTrigger>
                <span className="flex flex-1 flex-col gap-1 text-left">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">
                      {group.entries[0]?.item.name}
                    </span>

                    <span className="text-muted-foreground">
                      {group.entries.length} items
                    </span>

                    {(group.hasTotp || group.hasPasskey) && (
                      <Badge
                        variant="outline"
                        className="text-amber-600 dark:text-amber-400"
                      >
                        Protected
                      </Badge>
                    )}
                  </span>

                  <span className="text-xs text-muted-foreground">
                    {group.username} · {getReason(group)}
                  </span>
                </span>
              </AccordionTrigger>

              <AccordionContent className="min-w-0 space-y-3">

                {/* Comparison toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`text-sm ${
                      group.passwordStatus === "different"
                        ? "text-amber-600 dark:text-amber-400"
                        : group.passwordStatus === "match"
                          ? "text-green-600 dark:text-green-400"
                          : "text-muted-foreground"
                    }`}
                  >
                    {passwordLabels[group.passwordStatus]}
                  </span>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        toggleDetails(group.id);
                      }}
                    >
                      {showDetails
                        ? "Hide details"
                        : "Reveal details"}
                    </Button>

                    <JoinDuplicatesDialog group={group} />
                  </div>
                </div>

                {/* Side-by-side comparison */}
                <ComparisonCards group={group} showDetails={showDetails} />
              </AccordionContent>
            </AccordionItem>
          );
        })}
      </Accordion>
    </section>
  );
}
