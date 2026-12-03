import { useMemo, useState } from "react";

import {
  Clock,
  AlertTriangle,
  Copy,
  Info,
  CheckCircle2,
} from "lucide-react";

import { useJsonImported } from "@/context/jsonImportedContext";
import { isValidId, openInBitwarden, type DecryptedVault } from "@/lib/openInBitwarden";

import type {
  DuplicateEntry,
  DuplicateGroup,
} from "@/lib/vault/findDuplicates";

import {
  generateJoinPlan,
  getUrls,
  getMatchType,
  getUrlKey,
  getRevision,
  getRecentItems,
  formatRevision,
  type JoinPlan,
  type JoinSelection,
  type JoinSource,
  type JoinUrl,
} from "@/lib/vault/joinDuplicates";

import {
  prepareAutomaticJoin,
  type JoinResult,
} from "@/lib/vault/applyJoin";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatisticCards } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
  DialogClose,
} from "@/components/ui/dialog";

type Step = "selection" | "review";
type Mode = "manual" | "automatic";
type Selections = Map<number, Set<number>>;

export function OpenInBitwardenButton({
  itemId,
  className,
}: {
  itemId: string | null | undefined;
  className?: string;
}) {
  const { isDemo } = useJsonImported();
  return (
    <Button
      className={className}
      variant="outline"
      size="sm"
      disabled={isDemo || !isValidId(itemId)}
      onClick={() => {
        openInBitwarden(itemId);
      }}
    >
      Open in Bitwarden
    </Button>
  );
}

export function ItemBadges({
  entry,
  isRecent,
  isMain = false,
}: {
  entry: DuplicateEntry;
  isRecent: boolean;
  isMain?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {isMain && (
        <Badge variant="secondary">
          Main item
        </Badge>
      )}

      {isRecent && (
        <Badge
          variant="outline"
          className="border-green-500/30 bg-green-500/10 text-green-600 dark:text-green-400"
        >
          <Clock className="size-3" />
          Latest modified
        </Badge>
      )}

      {entry.hasTotp && (
        <Badge
          variant="outline"
          className="text-amber-600 dark:text-amber-400"
        >
          TOTP
        </Badge>
      )}

      {entry.hasPasskey && (
        <Badge
          variant="outline"
          className="text-amber-600 dark:text-amber-400"
        >
          Passkey
        </Badge>
      )}
    </div>
  );
}

// Shared item information and protection badges.
function ItemInformation({
  entry,
  isRecent,
  isMain = false,
}: {
  entry: DuplicateEntry;
  isRecent: boolean;
  isMain?: boolean;
}) {
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="break-words font-medium">
          {entry.item.name}
        </p>

        <ItemBadges entry={entry} isRecent={isRecent} isMain={isMain} />
      </div>

      <p className="break-all text-xs text-muted-foreground">
        {entry.item.login?.username ?? "—"}
      </p>

      <div
        className={`flex items-center gap-1.5 text-xs ${
          isRecent
            ? "font-medium text-green-600 dark:text-green-400"
            : "text-muted-foreground"
        }`}
      >
        <Clock className="size-3 shrink-0" />

        <span>
          Last modified: {formatRevision(entry)}
        </span>
      </div>
    </div>
  );
}

// Informational differences that do not prevent joining.
function AdditionalInformation({
  information,
}: {
  information: string[];
}) {
  if (information.length === 0) {
    return null;
  }

  return (
    <div className="space-y-1 rounded-md border bg-muted/30 p-3">
      {information.map((message) => {
        return (
          <div
            key={message}
            className="flex items-center gap-2 text-xs text-muted-foreground"
          >
            <Info className="size-3.5 shrink-0" />
            {message}
          </div>
        );
      })}
    </div>
  );
}

// Show removal warnings and relevant modification dates.
function Warnings({
  warnings,
  main,
  source,
}: {
  warnings: string[];
  main: DuplicateEntry;
  source: DuplicateEntry;
}) {
  if (warnings.length === 0) {
    return null;
  }

  const mainRevision = getRevision(main);
  const sourceRevision = getRevision(source);

  const validDates =
    mainRevision !== null &&
    sourceRevision !== null;

  const mainIsMoreRecent =
    validDates && mainRevision > sourceRevision;

  const sourceIsMoreRecent =
    validDates && sourceRevision > mainRevision;

  const showDates =
    warnings.includes("Different password") ||
    warnings.includes("Password comparison unavailable") ||
    sourceIsMoreRecent;

  return (
    <div className="space-y-3 rounded-md border border-amber-500/30 bg-amber-500/10 p-3">
      <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
        <AlertTriangle className="size-4 shrink-0" />

        <p className="text-sm font-medium">
          Requires manual review
        </p>
      </div>

      <ul className="list-disc space-y-1 pl-4 text-xs">
        {warnings.map((warning) => {
          return (
            <li key={warning}>
              {warning}
            </li>
          );
        })}
      </ul>

      {showDates && (
        <div className="space-y-2 rounded-md border bg-background/50 p-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">
                Main item
              </p>

              <p className="break-words text-xs font-medium">
                {main.item.name}
              </p>

              <p
                className={`text-xs ${
                  mainIsMoreRecent
                    ? "font-medium text-green-600 dark:text-green-400"
                    : "text-muted-foreground"
                }`}
              >
                {formatRevision(main)}
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">
                Source item
              </p>

              <p className="break-words text-xs font-medium">
                {source.item.name}
              </p>

              <p
                className={`text-xs ${
                  sourceIsMoreRecent
                    ? "font-medium text-green-600 dark:text-green-400"
                    : "text-muted-foreground"
                }`}
              >
                {formatRevision(source)}
              </p>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            Modification dates do not necessarily indicate
            which password is current.
          </p>
        </div>
      )}
    </div>
  );
}

// Display a proposed URL in manual or automatic mode.
function ProposedUrl({
  url,
  sources,
  mode,
  verified,
  changeVerification,
  copy,
  automaticStatus,
}: {
  url: JoinUrl;
  sources: JoinSource[];
  mode: Mode;
  verified: boolean;
  changeVerification: (checked: boolean) => void;
  copy: (text: string) => void;
  automaticStatus?: {
    added: boolean;
    reason?: string;
  };
}) {
  const names = sources
    .filter((source) => {
      return url.sourceIndexes.includes(source.entry.index);
    })
    .map((source) => source.entry.item.name)
    .join(", ");

  const canTransfer =
    !url.requiresReview || verified;

  return (
    <div
      className={`space-y-3 rounded-md border p-3 ${
        !canTransfer
          ? "border-amber-500/30 bg-amber-500/5"
          : ""
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="select-text break-all text-sm">
            {url.uri}
          </p>

          <p className="text-xs text-muted-foreground">
            Match: {getMatchType(url.match)}
          </p>

          <p className="break-words text-xs text-muted-foreground">
            From: {names}
          </p>
        </div>

        {mode === "manual" && (
          <Button
            variant="outline"
            size="sm"
            disabled={!canTransfer}
            onClick={() => {
              copy(url.uri);
            }}
          >
            <Copy className="size-3.5" />
            Copy
          </Button>
        )}
      </div>

      {!url.requiresReview && (
        <p className="flex items-center gap-2 text-xs text-green-600 dark:text-green-400">
          <CheckCircle2 className="size-3.5 shrink-0" />
          Within the main item's scope with matching credentials
        </p>
      )}

      {url.requiresReview && (
        <>
          {url.warnings.map((warning) => {
            return (
              <p
                key={warning}
                className="flex items-center gap-2 text-xs text-amber-600 dark:text-amber-400"
              >
                <AlertTriangle className="size-3.5 shrink-0" />
                {warning}
              </p>
            );
          })}

          <label className="flex items-start gap-2 rounded-md border bg-background/60 p-2">
            <Checkbox
              className="mt-0.5 shrink-0"
              checked={verified}
              onCheckedChange={(checked) => {
                changeVerification(checked === true);
              }}
            />

            <span className="text-xs">
              I've verified this destination and its match rule, and
              confirmed that using the main item's credentials here is appropriate.
            </span>
          </label>
        </>
      )}

      {mode === "automatic" && automaticStatus && (
        <p
          className={`text-xs font-medium ${
            automaticStatus.added
              ? "text-green-600 dark:text-green-400"
              : "text-amber-600 dark:text-amber-400"
          }`}
        >
          {automaticStatus.added
            ? "Will be added to the main item"
            : `Will not be added: ${
                automaticStatus.reason ?? "Requires review"
              }`}
        </p>
      )}
    </div>
  );
}

// Reusable heading for review sections.
function SectionHeading({
  title,
  count,
}: {
  title: string;
  count?: number;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">
        {title}
      </h3>

      {count !== undefined && (
        <Badge variant="outline">
          {count}
        </Badge>
      )}
    </div>
  );
}

export default function JoinDuplicatesDialog({
  group,
}: {
  group: DuplicateGroup;
}) {
  const {
    decryptedVault,
    applyVaultChanges,
  } = useJsonImported();

  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("selection");
  const [mode, setMode] = useState<Mode>("manual");

  const [vaultAtOpen, setVaultAtOpen] =
    useState<DecryptedVault | null>(null);

  const [mainIndex, setMainIndex] =
    useState<number | null>(null);

  const [selections, setSelections] =
    useState<Selections>(new Map());

  const [verifiedUrls, setVerifiedUrls] =
    useState<Set<string>>(new Set());

  const [confirmation, setConfirmation] =
    useState<JoinResult | null>(null);

  const [message, setMessage] = useState("");

  const recentItems = useMemo(() => {
    return getRecentItems(group);
  }, [group]);

  const main = group.entries.find((entry) => {
    return entry.index === mainIndex;
  });

  const mainIsOlder =
    main !== undefined &&
    getRevision(main) !== null &&
    recentItems.size > 0 &&
    !recentItems.has(main.index);

  // Convert UI selections into join planner selections.
  const joinSelection = useMemo<JoinSelection[]>(() => {
    return Array.from(selections.entries()).map(
      ([entryIndex, uriIndexes]) => {
        return {
          entryIndex,
          uriIndexes: Array.from(uriIndexes),
        };
      }
    );
  }, [selections]);

  // Reject selections if the vault changed while the dialog was open.
  const vaultIsCurrent =
    decryptedVault !== null &&
    decryptedVault === vaultAtOpen &&
    group.entries.every((entry) => {
      return decryptedVault.items[entry.index] === entry.item;
    });

  // Generate the original manual join plan.
  const result = useMemo<{
    plan: JoinPlan | null;
    error: string | null;
  }>(() => {
    if (!open) {
      return { plan: null, error: null };
    }

    if (!vaultIsCurrent) {
      return {
        plan: null,
        error: "The vault has changed. Close and reopen this dialog.",
      };
    }

    if (
      mainIndex === null ||
      joinSelection.length === 0
    ) {
      return { plan: null, error: null };
    }

    try {
      return {
        plan: generateJoinPlan(
          group,
          mainIndex,
          joinSelection
        ),
        error: null,
      };
    } catch {
      return {
        plan: null,
        error: "Unable to generate the join plan.",
      };
    }
  }, [
    open,
    vaultIsCurrent,
    group,
    mainIndex,
    joinSelection,
  ]);

  const plan = result.plan;

  // Preview the actual automatic modifications.
  const automaticResult = useMemo<{
    result: JoinResult | null;
    error: string | null;
  }>(() => {
    if (
      !open ||
      !vaultIsCurrent ||
      step !== "review" ||
      mode !== "automatic" ||
      !decryptedVault ||
      !plan ||
      mainIndex === null
    ) {
      return { result: null, error: null };
    }

    try {
      return {
        result: prepareAutomaticJoin(
          decryptedVault,
          group,
          mainIndex,
          joinSelection,
          verifiedUrls
        ),
        error: null,
      };
    } catch {
      return {
        result: null,
        error: "Unable to prepare the automatic join.",
      };
    }
  }, [
    open,
    vaultIsCurrent,
    step,
    mode,
    decryptedVault,
    plan,
    group,
    mainIndex,
    joinSelection,
    verifiedUrls,
  ]);

  const automatic = automaticResult.result;

  const proposedUrls = plan?.urlsToAdd ?? [];

  const availableUrls: JoinUrl[] = [];
  const pendingUrls: JoinUrl[] = [];
  for (const url of proposedUrls) {
    if (url.requiresReview && !verifiedUrls.has(getUrlKey(url))) {
      pendingUrls.push(url);
    } else {
      availableUrls.push(url);
    }
  }

  // Manual mode retains its previous removal safeguards.
  const manualCandidates =
    plan?.removalCandidates.filter((source) => {
      return !pendingUrls.some((url) => {
        return url.sourceIndexes.includes(source.entry.index);
      });
    }) ?? [];

  const manuallyRetained = [
    ...(plan?.requiresReview ?? []).map((source) => {
      return {
        source,
        reasons: source.warnings,
      };
    }),

    ...(plan?.removalCandidates ?? [])
      .filter((source) => {
        return !manualCandidates.includes(source);
      })
      .map((source) => {
        return {
          source,
          reasons: [
            ...source.warnings,
            "A selected URL still requires verification",
          ],
        };
      }),
  ];

  // Automatic mode displays the actual calculated result.
  const removalCandidates =
    mode === "automatic"
      ? automatic?.removed ?? []
      : manualCandidates;

  const retainedSources =
    mode === "automatic"
      ? automatic?.retained ?? []
      : manuallyRetained;

  const ignoredCount = group.entries.filter((entry) => {
    return (
      entry.index !== mainIndex &&
      !selections.has(entry.index)
    );
  }).length;

  const hasAutomaticChanges =
    automatic !== null &&
    automatic.newVault !== automatic.expectedVault;

  // Confirmation belongs to the exact preview being displayed.
  const confirmed =
    automatic !== null &&
    confirmation === automatic;

  function reset() {
    setStep("selection");
    setMode("manual");
    setMainIndex(null);
    setSelections(new Map());
    clearVerifications();
  }

  function changeDialogState(newState: boolean) {
    reset();

    setVaultAtOpen(
      newState ? decryptedVault : null
    );

    setOpen(newState);
  }

  function clearVerifications() {
    setVerifiedUrls(new Set());
    setConfirmation(null);
    setMessage("");
  }

  function selectMain(entry: DuplicateEntry) {
    if (mainIndex === entry.index) {
      return;
    }

    setMainIndex(entry.index);
    setSelections(new Map());

    clearVerifications();
  }

  function selectSource(entry: DuplicateEntry) {
    if (
      mainIndex === null ||
      entry.index === mainIndex
    ) {
      return;
    }

    setSelections((previous) => {
      if (previous.has(entry.index)) {
        return previous;
      }

      const next = new Map(previous);

      next.set(
        entry.index,
        new Set(
          getUrls(entry.item).map((url) => url.index)
        )
      );

      return next;
    });

    clearVerifications();
  }

  function ignoreItem(entry: DuplicateEntry) {
    clearVerifications();

    if (mainIndex === entry.index) {
      setMainIndex(null);
      setSelections(new Map());
      return;
    }

    setSelections((previous) => {
      const next = new Map(previous);
      next.delete(entry.index);
      return next;
    });
  }

  function changeUrl(
    entryIndex: number,
    uriIndex: number,
    checked: boolean
  ) {
    clearVerifications();

    setSelections((previous) => {
      const previousUrls = previous.get(entryIndex);

      if (!previousUrls) {
        return previous;
      }

      const next = new Map(previous);
      const urls = new Set(previousUrls);

      if (checked) {
        urls.add(uriIndex);
      } else {
        urls.delete(uriIndex);
      }

      next.set(entryIndex, urls);

      return next;
    });
  }

  function changeVerification(
    url: JoinUrl,
    checked: boolean
  ) {
    const key = getUrlKey(url);

    setConfirmation(null);

    setVerifiedUrls((previous) => {
      const next = new Set(previous);

      if (checked) {
        next.add(key);
      } else {
        next.delete(key);
      }

      return next;
    });
  }

  function changeMode(newMode: Mode) {
    setMode(newMode);
    setConfirmation(null);
    setMessage("");
  }

  function reviewJoin() {
    if (!plan || !vaultIsCurrent) {
      return;
    }

    clearVerifications();
    setStep("review");
  }

  function goBackToSelection() {
    clearVerifications();
    setStep("selection");
  }

  async function copyText(text: string) {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard unavailable");
      }

      await navigator.clipboard.writeText(text);

      setMessage("Copied to clipboard.");
    } catch {
      setMessage(
        "Unable to access the clipboard. Copy the URL manually."
      );
    }
  }

  function copyAllUrls() {
    if (availableUrls.length === 0) {
      return;
    }

    return copyText(
      availableUrls
        .map((url) => url.uri)
        .join("\n")
    );
  }

  function getAutomaticStatus(url: JoinUrl) {
    if (!automatic) {
      return undefined;
    }

    const key = getUrlKey(url);

    const added = automatic.addedUrls.some((entry) => {
      return getUrlKey(entry) === key;
    });

    const omitted = automatic.omittedUrls.find((entry) => {
      return getUrlKey(entry.url) === key;
    });

    return {
      added,
      reason: omitted?.reason,
    };
  }

  // Apply only the exact preview confirmed by the user.
  function applyAutomaticJoin() {
    if (
      mode !== "automatic" ||
      !automatic ||
      !confirmed ||
      !hasAutomaticChanges ||
      !vaultIsCurrent ||
      decryptedVault !== automatic.expectedVault
    ) {
      return;
    }

    applyVaultChanges(
      automatic.expectedVault,
      automatic.newVault
    );

    changeDialogState(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={changeDialogState}
    >
      <DialogTrigger
        render={
          <Button
            variant="outline"
            size="sm"
          />
        }
      >
        Join
      </DialogTrigger>

      <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {step === "selection"
              ? "Join duplicate items"
              : "Review join plan"}
          </DialogTitle>

          <DialogDescription>
            {step === "selection"
              ? "Choose the main item and select which entries and URLs to join."
              : mode === "manual"
                ? "Apply these changes manually in Bitwarden."
                : "Preview and apply changes to your local vault copy."}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-2">
          {/* Invalid or outdated plan */}
          {result.error && (
            <p
              role="alert"
              className="rounded-md border border-destructive/30 p-3 text-sm text-destructive"
            >
              {result.error}
            </p>
          )}

          {/* Selection step */}
          {step === "selection" && vaultIsCurrent && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 p-3">
                <span className="text-sm font-medium">
                  {group.username}
                </span>

                <div className="flex flex-wrap gap-2">
                  <Badge variant="outline">
                    {group.entries.length} items
                  </Badge>

                  <Badge variant="secondary">
                    {selections.size} joining
                  </Badge>

                  <Badge variant="outline">
                    {ignoredCount} ignored
                  </Badge>
                </div>
              </div>

              {mainIndex === null && (
                <p className="text-sm text-muted-foreground">
                  Select the item you want to keep first.
                </p>
              )}

              {mainIsOlder && (
                <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />

                  <p className="text-sm text-amber-600 dark:text-amber-400">
                    The main item is not the most recently
                    modified. Verify the credentials you want
                    to retain.
                  </p>
                </div>
              )}

              {main &&
                getRevision(main) === null && (
                  <p className="text-xs text-muted-foreground">
                    The main item's modification date is unknown.
                  </p>
                )}

              {group.entries.map((entry) => {
                const isMain =
                  entry.index === mainIndex;

                const isSource =
                  selections.has(entry.index);

                const urls = getUrls(entry.item);

                const selectedUrls =
                  selections.get(entry.index);

                const plannedSource = plan?.sources.find(
                  (source) => {
                    return source.entry.index === entry.index;
                  }
                );

                return (
                  <div
                    key={entry.index}
                    className={`space-y-3 rounded-lg border p-3 ${
                      isMain
                        ? "border-green-500/50 bg-green-500/5"
                        : isSource
                          ? "border-blue-500/50 bg-blue-500/5"
                          : "bg-card"
                    }`}
                  >
                    <ItemInformation
                      entry={entry}
                      isRecent={recentItems.has(entry.index)}
                      isMain={isMain}
                    />

                    {/* Keep, Join and Ignore */}
                    <div className="grid grid-cols-3 gap-1 rounded-md border p-1">
                      <Button
                        size="sm"
                        variant={isMain ? "default" : "ghost"}
                        aria-pressed={isMain}
                        onClick={() => {
                          selectMain(entry);
                        }}
                      >
                        Keep
                      </Button>

                      <Button
                        size="sm"
                        variant={isSource ? "default" : "ghost"}
                        aria-pressed={isSource}
                        disabled={
                          mainIndex === null || isMain
                        }
                        onClick={() => {
                          selectSource(entry);
                        }}
                      >
                        Join
                      </Button>

                      <Button
                        size="sm"
                        variant={
                          !isMain && !isSource
                            ? "secondary"
                            : "ghost"
                        }
                        aria-pressed={!isMain && !isSource}
                        onClick={() => {
                          ignoreItem(entry);
                        }}
                      >
                        Ignore
                      </Button>
                    </div>

                    {/* Individual URL selection */}
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground">
                        {isMain
                          ? "Existing URLs"
                          : isSource
                            ? "URLs to transfer"
                            : "URLs"}
                      </p>

                      {urls.length === 0 && (
                        <p className="text-xs text-muted-foreground">
                          No supported URLs.
                        </p>
                      )}

                      {urls.map((url) => {
                        return (
                          <label
                            key={url.index}
                            className="flex items-start gap-2 rounded-md border bg-background/60 p-2"
                          >
                            {isSource && (
                              <Checkbox
                                className="mt-0.5 shrink-0"
                                checked={
                                  selectedUrls?.has(url.index) ??
                                  false
                                }
                                aria-label={`Include URL ${url.index + 1}`}
                                onCheckedChange={(checked) => {
                                  changeUrl(
                                    entry.index,
                                    url.index,
                                    checked === true
                                  );
                                }}
                              />
                            )}

                            <div className="min-w-0 flex-1 space-y-1">
                              <p className="break-all text-xs">
                                {url.uri}
                              </p>

                              <p className="text-xs text-muted-foreground">
                                {getMatchType(url.match)}
                              </p>
                            </div>
                          </label>
                        );
                      })}
                    </div>

                    {isSource && plannedSource && (
                      <AdditionalInformation
                        information={plannedSource.information}
                      />
                    )}

                    {isSource && plannedSource && main && (
                      <Warnings
                        warnings={plannedSource.warnings}
                        main={main}
                        source={entry}
                      />
                    )}
                  </div>
                );
              })}
            </>
          )}

          {/* Review step */}
          {step === "review" && plan && (
            <>
              {/* Join mode */}
              <div className="grid grid-cols-2 gap-1 rounded-lg border bg-muted/30 p-1">
                <Button
                  variant={mode === "manual" ? "default" : "ghost"}
                  aria-pressed={mode === "manual"}
                  onClick={() => {
                    changeMode("manual");
                  }}
                >
                  Manual join
                </Button>

                <Button
                  variant={
                    mode === "automatic" ? "default" : "ghost"
                  }
                  aria-pressed={mode === "automatic"}
                  onClick={() => {
                    changeMode("automatic");
                  }}
                >
                  Automatic join
                </Button>
              </div>

              {mode === "automatic" && (
                <div className="flex items-start gap-2 rounded-md border bg-muted/30 p-3">
                  <Info className="mt-0.5 size-4 shrink-0" />

                  <p className="text-xs text-muted-foreground">
                    Automatic joins only modify the local working
                    vault. Changes can be undone and exported later.
                    Your original JSON and online vault are not modified.
                  </p>
                </div>
              )}

              {automaticResult.error && (
                <p
                  role="alert"
                  className="text-sm text-destructive"
                >
                  {automaticResult.error}
                </p>
              )}

              {/* Main item */}
              <div className="space-y-3 rounded-lg border border-green-500/30 bg-green-500/5 p-4">
                <h3 className="font-semibold text-green-600 dark:text-green-400">
                  1. Keep this item
                </h3>

                <ItemInformation
                  entry={plan.main}
                  isRecent={recentItems.has(plan.main.index)}
                  isMain
                />

                {mainIsOlder && (
                  <p className="flex items-start gap-2 text-xs text-amber-600 dark:text-amber-400">
                    <AlertTriangle className="size-4 shrink-0" />

                    A more recently modified item exists.
                    Verify the retained credentials.
                  </p>
                )}

                <OpenInBitwardenButton itemId={plan.main.item.id} />
              </div>

              {/* Proposed URL transfers */}
              <div className="space-y-3 rounded-lg border p-4">
                <SectionHeading
                  title="2. URLs to add to main item"
                  count={proposedUrls.length}
                />

                <p className="text-sm text-muted-foreground">
                  {mode === "manual"
                    ? "Add these URLs manually using their original match rules."
                    : "Approved URLs will be added with their original match rules."}
                </p>

                {proposedUrls.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    No new transferable URLs. Check item warnings
                    for conflicting or unsupported URL records.
                  </p>
                )}

                {proposedUrls.map((url) => {
                  return (
                    <ProposedUrl
                      key={getUrlKey(url)}
                      url={url}
                      sources={plan.sources}
                      mode={mode}
                      verified={verifiedUrls.has(
                        getUrlKey(url)
                      )}
                      changeVerification={(checked) => {
                        changeVerification(url, checked);
                      }}
                      copy={copyText}
                      automaticStatus={getAutomaticStatus(url)}
                    />
                  );
                })}

                {mode === "manual" &&
                  proposedUrls.length > 0 && (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground">
                          {availableUrls.length} available
                          {" · "}
                          {pendingUrls.length} pending verification
                        </span>

                        <Button
                          variant="outline"
                          size="sm"
                          disabled={availableUrls.length === 0}
                          onClick={copyAllUrls}
                        >
                          <Copy className="size-3.5" />

                          {pendingUrls.length === 0
                            ? "Copy all URLs"
                            : "Copy available URLs"}
                        </Button>
                      </div>

                      <p className="text-xs text-muted-foreground">
                        Add each URL separately. Match rules
                        must be configured manually.
                      </p>
                    </>
                  )}

                {mode === "automatic" && automatic && (
                  <p className="text-xs text-muted-foreground">
                    {automatic.addedUrls.length} will be added
                    {" · "}
                    {automatic.omittedUrls.length} will be skipped
                  </p>
                )}

                {message && (
                  <p
                    role="status"
                    className="text-xs text-muted-foreground"
                  >
                    {message}
                  </p>
                )}
              </div>

              {/* Removal candidates */}
              {(mode === "manual" || automatic) && (
                <div className="space-y-3 rounded-lg border p-4">
                  <SectionHeading
                    title={
                      mode === "automatic"
                        ? "3. Items to remove locally"
                        : "3. Removal candidates"
                    }
                    count={removalCandidates.length}
                  />

                  <p className="text-sm text-muted-foreground">
                    {mode === "manual"
                      ? "Save and test the main item before deleting any source entries."
                      : "These entries will be removed from the working vault after confirmation."}
                  </p>

                  {removalCandidates.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                      No eligible removal candidates.
                    </p>
                  )}

                  {removalCandidates.map((source) => {
                    return (
                      <div
                        key={source.entry.index}
                        className="space-y-3 rounded-md border p-3"
                      >
                        <ItemInformation
                          entry={source.entry}
                          isRecent={recentItems.has(
                            source.entry.index
                          )}
                        />

                        <AdditionalInformation
                          information={source.information}
                        />

                        {mode === "automatic" &&
                          source.information.length > 0 && (
                            <p className="text-xs text-muted-foreground">
                              The main item's folder and favorite
                              settings will be retained.
                            </p>
                          )}

                        <OpenInBitwardenButton itemId={source.entry.item.id} />
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Protected source entries */}
              {retainedSources.length > 0 && (
                <div className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-semibold text-amber-600 dark:text-amber-400">
                      {mode === "automatic"
                        ? "Preserved items"
                        : "Do not delete yet"}
                    </h3>

                    <Badge variant="outline">
                      {retainedSources.length}
                    </Badge>
                  </div>

                  <p className="text-sm text-muted-foreground">
                    {mode === "automatic"
                      ? "These entries will remain unchanged because they contain unresolved differences."
                      : "Resolve these differences before considering removal."}
                  </p>

                  {retainedSources.map(({ source, reasons }) => {
                    return (
                      <div
                        key={source.entry.index}
                        className="space-y-3 rounded-md border p-3"
                      >
                        <ItemInformation
                          entry={source.entry}
                          isRecent={recentItems.has(
                            source.entry.index
                          )}
                        />

                        <AdditionalInformation
                          information={source.information}
                        />

                        <Warnings
                          warnings={reasons}
                          main={plan.main}
                          source={source.entry}
                        />

                        <OpenInBitwardenButton itemId={source.entry.item.id} />
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Ignored items */}
              {plan.ignored.length > 0 && (
                <div className="space-y-3 rounded-lg border p-4">
                  <SectionHeading
                    title="Ignored items"
                    count={plan.ignored.length}
                  />

                  {plan.ignored.map((entry) => {
                    return (
                      <div
                        key={entry.index}
                        className="space-y-2 rounded-md border p-3"
                      >
                        <ItemInformation
                          entry={entry}
                          isRecent={recentItems.has(entry.index)}
                        />

                        <Badge variant="outline">
                          Untouched
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Join summary */}
              {(mode === "manual" || automatic) && (
                <div className="rounded-md border bg-muted/30 p-3">
                  <p className="text-sm font-medium">
                    Join summary
                  </p>

                  <div className="mt-3 grid grid-cols-2 gap-2 text-sm text-muted-foreground">
                    <span>Main items</span>

                    <span className="text-right">
                      1
                    </span>

                    <span>Proposed URLs</span>

                    <span className="text-right">
                      {proposedUrls.length}
                    </span>

                    <span>
                      {mode === "automatic"
                        ? "URLs to add"
                        : "URLs available to copy"}
                    </span>

                    <span className="text-right">
                      {mode === "automatic"
                        ? automatic?.addedUrls.length ?? 0
                        : availableUrls.length}
                    </span>

                    <span>
                      {mode === "automatic"
                        ? "Items to remove"
                        : "Removal candidates"}
                    </span>

                    <span className="text-right">
                      {removalCandidates.length}
                    </span>

                    <span>Requiring manual review</span>

                    <span className="text-right">
                      {retainedSources.length}
                    </span>

                    <span>Ignored items</span>

                    <span className="text-right">
                      {plan.ignored.length}
                    </span>
                  </div>
                </div>
              )}

              {/* Automatic join confirmation */}
              {mode === "automatic" && automatic && (
                <>
                  <StatisticCards
                    stats={[
                      {
                        label: "URLs added",
                        value: automatic.addedUrls.length,
                      },
                      {
                        label: "Items removed",
                        value: automatic.removed.length,
                      },
                      {
                        label: "Vault items remaining",
                        value: automatic.newVault.items.length,
                      },
                    ]}
                  />

                  {hasAutomaticChanges ? (
                    <label className="flex items-start gap-3 rounded-md border p-3">
                      <Checkbox
                        className="mt-0.5 shrink-0"
                        checked={confirmed}
                        onCheckedChange={(checked) => {
                          setConfirmation(
                            checked === true ? automatic : null
                          );
                        }}
                      />

                      <span className="text-sm">
                        I've verified the websites and retained
                        credentials, reviewed the removal candidates,
                        and accept the loss of any listed source
                        metadata.
                      </span>
                    </label>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      No automatic changes can be applied with
                      the current selection.
                    </p>
                  )}
                </>
              )}

              <p className="text-xs text-muted-foreground">
                Warnings are based on the imported JSON.
                Information missing from the export cannot be verified.
                No changes have been made to the online Bitwarden vault.
              </p>
            </>
          )}
        </div>

        <DialogFooter>
          {step === "selection" ? (
            <>
              <DialogClose
                render={<Button variant="outline" />}
              >
                Cancel
              </DialogClose>

              <Button
                disabled={!plan || !vaultIsCurrent}
                onClick={reviewJoin}
              >
                Review join
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="outline"
                disabled={!vaultIsCurrent}
                onClick={goBackToSelection}
              >
                Back
              </Button>

              <DialogClose
                render={<Button variant="outline" />}
              >
                Close
              </DialogClose>

              {mode === "automatic" && (
                <Button
                  disabled={
                    !confirmed ||
                    !hasAutomaticChanges ||
                    !vaultIsCurrent
                  }
                  onClick={applyAutomaticJoin}
                >
                  Apply join locally
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
