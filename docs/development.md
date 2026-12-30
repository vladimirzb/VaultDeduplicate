# Developer guide

[Back to Vault Deduplicate](../README.md) · [Run and test](#development-and-testing) · [Architecture](#architecture) · [Matching](#duplicate-detection) · [Joins](#local-joins) · [Security](#security-and-limitations) · [Releases](#releases)

Vault Deduplicate uses Electron, React and TypeScript. Run the built-in demo to explore the review and export flows without using real credentials.

**Try the demo vault** offers [Everyday duplicates](../src/lib/vault/demo.json), [Multiple passkeys](../src/lib/vault/demo-passkeys.json) and [Edge cases · 120 items](../src/lib/vault/demo-edge-cases.json). All samples use the public password (`Vault demo password`) and go through the same validation and decryption as a personal export. Choosing your own file always starts with an empty password field, even if its name matches a sample.

The second sample uses five synthetic passkeys. Keep **Main account** and back up all four source passkeys and the phone’s extra TOTP. Verify the three websites. Approving the laptop and phone archives should leave two active logins and add five hidden key backups and two custom fields from *Travel tablet*. Choose **Archive** on *Travel tablet* to copy its note too. After applying the join, the main login should show seven custom fields and the archived tablet should still show two. Undo should restore the four original logins and their counts.

The third sample contains 110 active logins, four active non-login items, three archived logins and three trashed logins. It includes intentionally incomplete key records, conflicting fields, unsupported rules and repeated IDs. After editing the synthetic cases, run `node scripts/createEdgeVault.mjs` to regenerate the encrypted file. [The fixture tests](../tests/edgeVault.test.mjs) open the bundled file, preview every group across all modes and check a protected join through encryption and decryption.

## Development and testing

Run all commands from the repository root, where `package.json` and `.git` live. Use Node.js 24.22.2 to match CI. The app needs a desktop session and the system libraries required by Electron.

```bash
npm ci
npm run lint
npm test
npm run dev
```

`npm run dev` checks types, builds the React interface with Vite, compiles the desktop bridge with TypeScript and launches Electron. Restart after editing. `npm run build` performs the same checks and writes both outputs to `dist/` without opening a window.

Run `npm run lint` from the repository root to check `src/` and `electron/`. The [ESLint configuration](../eslint.config.js) reads both TypeScript projects and treats warnings as failures. It checks promise handling, exhaustive switches, imports, equality, React Hooks and JSX accessibility.

Keep files within 400 lines, nesting within three levels and function complexity at 15 or less. Application functions take up to four parameters. The function limit is 80 lines in `.ts` and `.cts` files and 150 in `.tsx` files, excluding blank lines and comments. Split functions where the responsibility changes.

Use guard clauses for early exits and name complicated decisions before rendering JSX. ESLint flags nested or redundant ternaries, negated two-way branches and unnecessary `else` blocks. In `src/lib/` and `electron/`, give meaningful numbers names that explain their purpose. The additional application rules exclude shadcn components in `src/components/ui/`.

`npm test` checks desktop types and runs the unit tests. CI runs `npm run test:unit` followed by `npm run build` so the desktop type check runs once. On Linux with Bash and `jq`, the [release tests](../tests/release.test.mjs) also exercise the workflow’s shell commands using a simulated GitHub CLI.

After `npm run build`, run `npm run test:ui` in a desktop session. The [Playwright tests](../tests/ui/vault.test.mjs) launch the built interface in sandboxed Electron with temporary profiles. They check the demo join, URL verification, masking, Undo and an encrypted 2,500-item vault. The save tests supply a temporary destination or cancellation in place of the OS picker. They reopen an encrypted export and check that closing the window after canceling a save still warns about unsaved work. Linux CI uses `xvfb-run -a npm run test:ui` for a virtual display.

The main process, encryption worker and unit tests use [Node’s built-in TypeScript support](https://nodejs.org/api/typescript.html#type-stripping). Use relative paths with explicit `.ts` extensions for runtime imports in desktop code and the vault modules that tests load directly. Run `npm run check:desktop` to check the desktop code, including the bridge, without writing any files.

The [sandboxed preload](https://www.electronjs.org/docs/latest/tutorial/esm#sandboxed-preload-scripts-cant-use-esm-imports) runs inside the window before React starts. It expects plain JavaScript and loads Electron with `require("electron")`. Edit [electron/desktopBridge.cts](../electron/desktopBridge.cts). The `.cts` extension tells TypeScript to produce CommonJS JavaScript.

After the type checks and Vite build, `npm run build:preload` removes the type annotations and writes just `dist/desktopBridge.cjs`. Electron loads that file automatically. The bridge imports `Desktop` only as a type, so it needs no runtime access to `vault.ts`.

On NixOS, `npm run dev` uses `nix-build` to get the matching Electron major version from `<nixpkgs>` with its GTK libraries. The first run may download the package. If you already have a compatible Electron, set `ELECTRON_OVERRIDE_DIST_PATH` to the directory containing its executable. Release builds still use the version pinned in `package.json`.

### Build installers

Use `npm run pack` for an unpacked application or `npm run dist` to build the configured installers for the current platform. Outputs go in `release/`. Both commands disable publishing.

Linux release builds need RPM tools, Flatpak and Flatpak Builder. Configure Flathub for the build user to fetch the Freedesktop 26.08 runtime and Electron BaseApp. The [electron-builder Flatpak target](https://www.electron.build/v26/docs/flatpak/) packages the Electron app directory directly into a single `.flatpak` bundle for GitHub Releases.

```bash
flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
npm run dist -- --linux flatpak --x64
```

On a Mac, build the same [universal DMG](https://www.electron.build/v26/docs/mac/) as the release workflow. The app includes both Intel and Apple silicon executables.

```bash
npm run dist -- --universal
```

After packaging, run `node .github/ci/smoke-test.mjs` from the repository root on a desktop. On Linux CI, prefix the command with `xvfb-run -a`. The test launches the unpacked application in a temporary profile and checks the import screen, desktop bridge and Bitwarden SDK using an empty synthetic vault. It exits after the check and fails if the app hangs for 45 seconds. Test the actual installers separately.

Ubuntu runners with restricted user namespaces load a temporary AppArmor profile for each of the two Electron executables. The sandbox stays enabled. If a native test fails to launch, rerun the job with debug logging enabled and check the `pw:browser` lines for missing libraries or sandbox errors.

### Release signing

For [Windows signing](https://www.electron.build/v26/docs/features/code-signing/) and [macOS notarization](https://www.electron.build/v26/docs/features/code-signing/notarization/), configure the following GitHub Actions repository secrets for each platform you sign. Keep certificate files and passwords out of Git. Only the matching platform’s packaging step receives its credentials on a version tag push.

| Platform | Secrets | Verification |
| --- | --- | --- |
| Windows | `WIN_CSC_LINK` with the base64-encoded code signing PFX and `WIN_CSC_KEY_PASSWORD` | Both the EXE and MSI must have valid Authenticode signatures. |
| macOS | `MAC_CSC_LINK` with the base64-encoded Developer ID Application P12, `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_TEAM_ID` and `APPLE_APP_SPECIFIC_PASSWORD` | The workflow verifies the universal app signature, stapled Apple notarization ticket and disk image. |

With no credentials for a platform, the workflow builds an unsigned Windows preview or an ad hoc signed Mac preview. Partial credentials fail the build. Review the signing status in the draft before publishing. Manual test builds always use preview settings.

### Test an export in Bitwarden

1. In a dedicated Bitwarden test account, create synthetic logins, custom fields, a folder, a secure note, and other supported items you want to verify. Use reserved domains and fictional credentials. Export a password-protected JSON file.
2. Import it into Vault Deduplicate. Check the initial counts, make a known change, and export to a new file with a different password.
3. Import the result into a separate empty Bitwarden test vault. Check active and archived items separately on a plan with Archive. Verify names, folder assignments, URI strings and match rules, notes, custom fields and authentication metadata. Compare fields and counts with the expected fixture and retain the original test backup.
4. On each target platform, also exercise cancellation, existing destinations, closing with unsaved work, and keyboard navigation through the packaged dialogs.

The [encrypted SDK fixtures](../tests/fixtures) were created offline with `@bitwarden/sdk-internal@0.2.0-main.1334` using `exporters().export_vault` with PBKDF2 and Argon2id. They contain two synthetic logins, a folder, custom fields and different URL match rules. The desktop tests join them and independently authenticate and decrypt the output with Node. Test import into an empty Bitwarden account separately before publishing.

## Architecture

The React renderer handles search, comparison, merging and undo. Electron loads the built UI from `vault://app/index.html` in a sandboxed window. Development uses the same local origin and security policy as a packaged build.

```mermaid
flowchart LR
    File["Selected encrypted JSON"] --> UI["React renderer<br/>Editing session"]
    UI <-->|"URL lists and item indexes"| Scan["Local duplicate scan<br/>Web Worker"]
    UI <-->|"Typed methods"| Bridge["Isolated preload"]
    Bridge <-->|"Validated IPC"| Main["Electron main process"]
    Main <-->|"One operation at a time"| Worker["Temporary worker<br/>Bitwarden SDK · WebAssembly"]
    Main -->|Native save dialog| Save["New encrypted JSON"]
    Main -->|Confirmed item ID| Browser["System browser"]
```

## Project structure

**Start with [`startApp()` in electron/main.ts](../electron/main.ts).** The `main` field in [package.json](../package.json) points directly to `electron/main.ts`. Electron runs this file to open the window. Inside that window, [src/main.tsx](../src/main.tsx) starts React.

To follow a request, select **Try the demo vault** and then **Unlock vault**.

1. React calls `window.desktop.decrypt(json, password)`. The desktop bridge sends the request to the `vault:decrypt` handler in `main.ts`.
2. The handler checks which window sent the request. It calls `runCryptoInWorker()`, which checks input types and password limits and starts a temporary background thread called a worker.
3. The worker loads `crypto.ts`, decrypts the vault and returns the result. The worker exits and React displays the items. The original file stays untouched.

| File | Responsibility |
| --- | --- |
| [electron/main.ts](../electron/main.ts) | Starts the app, creates the window, checks requests from React and opens system dialogs. |
| [electron/windowSecurity.ts](../electron/windowSecurity.ts) | Limits what the window can load and which permissions it gets. Builds a Bitwarden link from a valid item ID. |
| [electron/desktopBridge.cts](../electron/desktopBridge.cts) | Defines the preload script. Gives React four methods through `window.desktop` to decrypt, export, open an item and zoom. |
| [electron/cryptoWorker.ts](../electron/cryptoWorker.ts) | Checks input types and password limits, then runs one encryption or decryption request in the background. |
| [electron/crypto.ts](../electron/crypto.ts) | Derives keys and uses the Bitwarden SDK to encrypt and decrypt vaults. |
| [electron/vault.ts](../electron/vault.ts) | Defines vault data types, checks imported JSON and describes the methods React can call. |
| [electron/save.ts](../electron/save.ts) | Writes the encrypted export to a new file and refuses to overwrite existing files. |
| [src/main.tsx](../src/main.tsx) and [App.tsx](../src/App.tsx) | Theme, zoom, close guard, import, unlock and demo |
| [src/context](../src/context) | Editing session, undo and reset |
| [src/lib/vault/vaultState.ts](../src/lib/vault/vaultState.ts) | Tracks the last successful export and checks for unsaved changes |
| [src/lib/vault](../src/lib/vault) | Duplicate detection, URL matching, join plans, search and synthetic demo data |
| [src/pages](../src/pages) | Page navigation, search, filters and progress |
| [components/vault](../src/components/vault) | Item list, item details, JSON and export dialogs |
| [components/duplicates](../src/components/duplicates) | Duplicate groups, side-by-side comparisons and group editing |
| [components/join](../src/components/join) | Login selection, transfer choices, warnings and confirmation |
| [join/diagram](../src/components/join/diagram) | Preview and history diagrams, field details and Mermaid rendering |
| [components/shared](../src/components/shared) | Login indicators, field values, masking controls and pagination |
| [.github/workflows/release.yml](../.github/workflows/release.yml) | GitHub Actions triggers, build jobs and draft release checks |
| [.github/ci/package.mjs](../.github/ci/package.mjs) | Signing options and installer checks for manual and tagged builds |
| [.github/ci/collect-dependencies.mjs](../.github/ci/collect-dependencies.mjs) | Frontend package sources and the release dependency inventory |
| [.github/ci/electron-builder.yml](../.github/ci/electron-builder.yml) | Package targets, Electron fuses, application ID and Flatpak permissions |

### Code dependencies

Arrows point from a source file to a runtime dependency. **All items** and **Archived** share a table in [VaultItems.tsx](../src/components/vault/VaultItems.tsx) and keep separate searches and page positions. A join, Undo or Reset clears the selection because the item indexes can change. Each search filters the whole list before the table renders up to 200 rows. Opening an item reuses the visible rows. Both views and **Duplicates** use `searchVault.ts` for filtering. `VaultJsonDialog.tsx` reads pages from [jsonView.ts](../src/lib/vault/jsonView.ts), which uses jsdiff's `diffArrays()` on the lines of changed records. Pages and dialogs read from `jsonImportedContext.tsx`, where the join dialog also submits new vault snapshots.

```mermaid
flowchart TB
    subgraph React["React source dependencies"]
        Main["main.tsx<br/>Bootstrap"]
        App["App.tsx<br/>Import and navigation"]
        Ctx["jsonImportedContext.tsx<br/>Vault state"]
        Vault["VaultPage.tsx<br/>Vault list and deferred duplicate view"]
        Dup["DuplicatesPage.tsx<br/>Duplicate review"]
        Progress["ProgressPage.tsx<br/>Applied joins"]
        Join["JoinDuplicatesDialog.tsx<br/>Join review"]
        Compare["VaultJsonDialog.tsx<br/>View and compare JSON"]
        Export["ExportVaultDialog.tsx<br/>Native export request"]
        Demo["demo.json<br/>Encrypted sample export"]

        Main --> App
        Main -->|Mounts provider| Ctx
        Ctx --> State["vaultState.ts<br/>Export status"]
        App --> Vault & Demo
        Vault -->|First visit| Dup
        Vault --> Items["VaultItems.tsx<br/>All items and archive"]
        Items -->|Join selected| Join
        Vault --> Progress & Compare & Export
        Dup --> Groups["DuplicateGroups.tsx<br/>Login comparison"] --> Join
        Dup --> Editor["EditGroupDialog.tsx<br/>Group membership"]
        Join --> Logins["JoinLogins.tsx<br/>Login selection"]
        Logins --> Verify["VerifyLogin.tsx<br/>Compare logins"]
        Verify --> Keys["VerifyKeys.tsx<br/>TOTP and passkey choices"]
        Join --> Review["JoinReview.tsx<br/>Review changes"]
        Review --> Preview["JoinPreview.tsx<br/>Interactive confirmation"]
        Progress --> Diagram["JoinDiagram.tsx<br/>Applied join history"]
        Preview & Diagram --> Renderer["renderJoinDiagram.ts<br/>Local Mermaid layout"]
    end
```

```mermaid
flowchart TB
    subgraph Logic["Vault logic dependencies"]
        View["VaultPage.tsx<br/>Deferred duplicate scan"]
        JoinUI["JoinDuplicatesDialog.tsx<br/>Join review"]
        Find["findDuplicates.ts<br/>Duplicate detection"]
        Apply["applyJoin.ts<br/>Join preview"]
        Plan["joinDuplicates.ts<br/>Join planning and URL scope"]

        View --> Find
        View --> Scan["duplicateWorker.ts"] --> Find
        JoinUI --> Apply & Plan
        JoinUI --> Summary["joinSummary.ts<br/>Transfer labels and outcomes"]
        Apply -->|Regenerates plan| Plan
        Apply --> Fields["joinFields.ts<br/>Custom field copies"]
        Apply --> Keys["joinKeys.ts<br/>TOTP and passkey transfers"]
        Fields --> Keys
        Plan --> Source["joinSource.ts<br/>Access checks and warnings"]
        Plan -->|Shares public/private suffix parsing| Find
    end
```

## Duplicate detection

`findDuplicates.ts` considers active login items (`type === 1`) with non-blank usernames. Archived and deleted items stay in the export and are excluded from joins. The scan groups logins by the original, case-sensitive username and normalizes repeated URLs once per scan. The duplicate page defers its first scan until you open it. A [local Web Worker](../src/lib/vault/duplicateWorker.ts) receives the mode and lists of item indexes and URL strings grouped by username. It sends back group membership and the links connecting each group. React attaches the original items from the matching vault snapshot and calculates password status. Search and sorting reuse those results. A new snapshot or mode cancels the previous scan. Each group renders its comparison table on expansion.

Each group counts a login with TOTP or passkeys once as protected. A TOTP field containing only whitespace is marked **Invalid TOTP**. The app keeps the login and blocks copying or overwriting that field.

[`compareLogins.ts`](../src/lib/vault/compareLogins.ts) compares the original field values before formatting and masking them for **Only differences**. Two URLs on the same host can differ in their match rules or paths. The comparison also covers folders, reprompt settings, organizations, collections, attachments and extra item or login properties. The **Additional data** column hides values behind numbered variants. It compares extra fields by name and preserves array order.

```mermaid
flowchart TD
    Working["Current decrypted vault<br/>Input snapshot"]
    subgraph Detection["findDuplicates.ts · Duplicate detection"]
        Group["Filter active logins with non-blank usernames<br/>Group by exact, case-sensitive username"]
        Normalize["Normalize each distinct URL in eligible groups<br/>tldts JavaScript library · parse()"]
        Pair["Match hostnames in Strict or base domains in Balanced and Broad<br/>Add similar names only in Broad"]
        Connected["Keep one link for each connection between separate groups<br/>Discard singleton groups"]
        Annotate["Add password status and TOTP/passkey indicators"]
        Group --> Normalize --> Pair --> Connected --> Annotate
    end
    Working --> Group
    Annotate --> Output["DuplicateGroup array<br/>Detection result supplied to DuplicatesPage.tsx"]
```

- **Strict** compares normalized hostnames. Subdomains must match. Ports, paths, scheme and trailing DNS dots do not affect the hostname.
- **Balanced** is the default for each newly opened vault. It connects matching registrable domains, such as `help.steampowered.com` and `store.steampowered.com`.
- **Broad** adds fuzzy matches. They need at least five consecutive characters covering at least 35% of the shorter domain label. For example, `steampowered.com` and `steamcommunity.com` share `steam`. The scanner processes labels in order of increasing minimum match length. Each label checks existing shorter thresholds and adds its own substrings only at its own threshold.
- **URL normalization** handles HTTP(S) addresses, supported addresses without a scheme and public and private suffixes. It skips IP addresses, embedded credentials and unrecognized suffixes. Fuzzy matching also skips Punycode labels. Regular expression, Never and unknown rules supply no matching evidence. Their records stay on the login and the join planner checks them separately.

Exact matches take priority. For example, 500 logins with the same username and domain need 499 links to connect the group. Storing every matching pair would require 124,750 links. The scanner counts each domain once per login. **Same domain** requires at least one domain shared by every login. If A matches B and B matches C on a different domain, **Connected by domain matches** explains the group.

**Why grouped?** lists the login names and the hostname, domain or shared text for each retained link. Rebuild the links when switching modes. Filtering completed groups could discard two exact pairs linked by a single fuzzy match. Switching modes asks for confirmation when the current scan has edited or hidden groups.

**Duplicates** filters and sorts the full set before showing up to 200 groups per page. Search, sort and mode changes return to the first page. All three searchable views share [page controls](../src/components/shared/PageControls.tsx) and reserve item numbers case-insensitively so a pasted label identifies one item.

**Edit group** lists current members first and searches all active logins. Each edit belongs to the current scan. `selectedLoginGroup()` rebuilds the comparison and join inputs from the checked indexes. The original group ID stays stable even if the first login changes. Groups can overlap, so search totals count distinct login indexes. Fewer than two checked logins hides the suggestion. **Restore detected groups** returns to the scanner’s results. Editing a group leaves vault data and join history untouched.

## Compact review layout

Give each step one accessible title and a short progress indicator. Keep the chosen login visible and identify same-name entries by their item number. Use a single outcome per source and omit empty categories. Put timestamps, field names and other supporting details in keyboard-accessible disclosures when they do not affect a decision.

In **Verify access**, group key and custom field choices by source login. List all sources beside the selected login’s comparison with the kept login. Stack the list above the comparison in narrow windows. Keep choices when switching sources and mask sensitive values in **Entry details**.

Keep TOTP and passkey backups separate from the source’s **Custom fields**. Align the field columns with the login comparison. Show only fields that each login currently owns, pairing matches and conflicts. Give each eligible source field its own checkbox, checked by default. Show **Recommended** in green when all eligible fields are selected. Mark unchecked fields **Skipped** in yellow and show the skipped count in the source list and preview. Keep warnings visible when the field list is collapsed. Reveal the proposed name only with its source field.

Flag skipped TOTP keys beside the choice and in the source list. Clear the warning when the same key is selected for active use or backup. A matching active key needs no skipped-transfer warning. Keep transfer restrictions and archive approvals independent.

In **Compare logins**, show both usernames and give each password and passkey its own reveal button. Keep the values masked until individually revealed. Hide them on Escape, window blur or a source change. Label every passkey with its site and number, including the kept login’s passkeys.

Each passkey starts on **Don’t copy**. Distinguish **Copy for sign-in** from backup actions. For both passkeys and TOTP, show the kept login’s name and **(Hidden custom field)** in the menu and the selected value. Identify existing or shared backups before selection. Only selected backups count in the join summary. The source keeps its original keys and stays active unless it qualifies for archiving and the user approves it in the next step.

Show the selected source’s URLs and match rules beside the kept login’s. Each proposed destination has one checkbox shared by its contributing sources. Both the address and the rule label the checkbox. Mask embedded credentials in labels and visible addresses. Flag skipped URLs in the source list. Keep the separate URL list for URL-only detector matches. Joins from **All items** always show the side-by-side credential comparison.

Use green text and a check mark for matches. Compare complete URL records including match rules and additional properties. Compare stored TOTP values and complete passkey records. A shared site alone cannot establish that two keys match.

Put shared warnings beside the affected controls and exceptions beside the specific login or URL. Keep full addresses, match rules, skipped destinations and protection reasons visible. Use text alongside icons and check both themes.

Keep sensitive values masked. Show which keys become active and which are stored as hidden fields. Keep general guidance about revealing and autofilling backup fields in the README. Keep approval for a key's source separate from the final join confirmation. Show the consequences of archiving, removing, or importing before the user commits. When testing a layout change, check keyboard navigation, zoom, long labels, skipped transfers and changes to an approved plan.

## Local joins

Each join uses the current working copy. The original export and live Bitwarden entries stay unchanged. Check the live entries for attachments and later edits.

**Join selected** builds a group directly from two or more active logins in **All items**. The selection spans searches and pages. Its indexes refer to the current working copy and clear whenever that copy changes. `selectedLoginGroup()` validates the indexes and reuses the scanner’s original item bindings without running the worker. Users can select logins with different domains or usernames. A missing, blank or different username blocks key transfers, archiving and removal and requires approval for new URLs.

The dialog has three steps.

1. **Select** shows all logins together in **Choose logins to join**. Logins checked in **All items** or **Edit group** start on **Join**. Untouched detector matches start on **Ignore**. **Review join** requires exactly one **Keep** and at least one **Join**. Choosing a new **Keep** returns the previous one to **Ignore** and preserves all other **Join** choices. URLs and match rules are read-only here.
2. **Verify** is the only step for choosing which URLs to transfer. `generateJoinPlan()` identifies proposed destinations and warnings. Each proposed URL and match rule pair starts selected unless it requires explicit verification. `prepareAutomaticJoin()` accepts an optional active TOTP source, TOTP backups, individual passkey actions and custom field exclusions keyed by source and field index. Clearing a newly selected active TOTP clears dependent TOTP backups.
3. **Confirm** shows skipped URLs, the resulting counts and reasons to keep sources active. If the vault already has archived items, the preview separates newly archived items from the total. The action defaults to **Archive duplicates**. Changing the action or going back to Verify clears source approvals. Back preserves **Keep duplicates active** and resets **Remove duplicates from export** to **Archive duplicates**. Returning to Select also clears URL, key and custom field choices.

The preview and **Progress** share [summarizeJoin](../src/lib/vault/joinSummary.ts). It reads the same `JoinResult` as the approval controls and keeps display names, outcomes, counts, generated labels and per-field decisions in source order. Only added URLs receive shared numbers. The total counts distinct additions across the whole join. The planner includes unsupported URL records and conflicting metadata in skipped transfers. History stores per-source skipped URL counts and generated key labels. Repeated identical URL records on one source are counted separately from shared URLs across sources. The join records note order as it appends distinct notes and identifies reused paragraphs.

TOTP numbers follow the full duplicate group before any source is ignored. For a matching TOTP or passkey backup, the first selected source supplies the new hidden field. Other sources can explicitly share it without inheriting archive approval. A checked custom field containing the same generated backup shares that copy. Fields with extra metadata stay separate. Field and passkey comparisons ignore object property order while preserving array order.

Number passkeys once per join, starting with the kept login and continuing through all sources in plan order. Compare all properties recursively, ignoring object property order while preserving array order and values. Use this comparison for passkey numbers, set comparisons and backup reuse. Preserve the original record in the export. Records missing a credential ID, site or key value always get separate numbers. Keep choices and reveals independent by login and position even when two records share a number.

[JoinPreview](../src/components/join/diagram/JoinPreview.tsx) shows all sources in a continuous scroll. Each group of up to four repeats the kept login so arrowheads stay separate and the destination stays close to its sources. Solid arrows show copies. Dashed arrows on the opposite side lead to a list of originals marked for archiving or removal. A source with no transfers can still appear on that list.

The preview sends only generated IDs, card dimensions and connections to the bundled [Mermaid renderer](../src/components/join/diagram/renderJoinDiagram.ts). Each group follows [Mermaid’s React integration](https://mermaid.js.org/config/usage.html). It mounts one diagram, calls `update` when choices or measurements change, and calls `destroy` on unmount. React [measures the cards before paint](https://react.dev/reference/react/useLayoutEffect) and keeps their names, controls, warnings and transfer labels in reading order.

Mermaid’s [extension hooks](https://mermaid.js.org/community/plugin-makers-guide.html) reserve space for the cards with `label.box`, reverse routes to the left-hand destination in `postLayout`, and position the cards and labels in `afterMount`. Invisible links preserve source order and reserve the destination column before the first approval so the controls stay in place. In narrow windows, transfer labels move inside each source card. Below 28 rem of available width or if rendering fails, the cards stack with all controls and warnings intact.

Each protected source that qualifies for archiving or removal starts on **Keep active**. Its own **Archive** or **Remove** button approves that source independently. The destination lists count the originals in each group, and the footer covers the entire join. **Review removal** opens a separate confirmation before a join can exclude any login from the export.

[JoinDiagram](../src/components/join/diagram/JoinDiagram.tsx) uses the same Mermaid renderer for **Progress**. Each page shows up to four sources from the selected join. Dashed arrows show which of those logins were archived or removed. Removal details separate lost source metadata from matching data already on the kept login. Different notes, custom fields or password histories block removal.

The group assigns item numbers before pagination so shortened names stay distinct. Only generated identifiers, numbers and fixed labels enter Mermaid syntax. After layout, the renderer inserts login names as plain text and places Lucide icons beside transfer labels. The accessible description includes full labels. The history diagram omits URL values, usernames, field values and credentials. If rendering fails, **Progress** shows the source names, outcomes and transfers as text.

Archiving sets only [`archivedDate`](https://github.com/bitwarden/clients/blob/main/libs/common/src/models/export/cipher.export.ts) on each eligible source, using one UTC timestamp for the preview. Applying the join saves that exact snapshot. **Keep duplicates active** leaves every source untouched. **Remove duplicates from export** omits eligible sources by their original indexes. Archived items count toward the export and import limits. [Bitwarden Archive](https://bitwarden.com/help/managing-items/#archive) requires a paid plan. The app makes no account or subscription checks. [Bitwarden imports](https://bitwarden.com/help/import-data/) create new entries and leave existing online items unchanged.

```mermaid
flowchart TD
    Selection["JoinDuplicatesDialog.tsx<br/>Choose the kept login and source logins"]
    Plan["joinDuplicates.ts<br/>generateJoinPlan() returns proposed URLs and warnings"]
    Scope["Verify access<br/>Check URL rules and choose URLs, keys and custom fields"]
    Prepare["applyJoin.ts<br/>prepareAutomaticJoin() builds an immutable candidate"]
    Preview["JoinPreview.tsx<br/>Shows transfers, outcomes and source approvals"]
    Removal["Review removal<br/>Confirm which logins leave the export"]
    Confirm{"Confirmed exact preview,<br/>with changes and current snapshot?"}
    Commit["jsonImportedContext.tsx<br/>applyVaultChanges() checks snapshot identity and records undo"]
    Unchanged["Application state<br/>Working vault stays as-is"]

    Selection --> Plan --> Scope --> Prepare --> Preview
    Preview -->|Archive or keep active| Confirm
    Preview -->|Remove from export| Removal --> Confirm
    Preview -->|Action or approval changes| Prepare
    Confirm -->|Yes| Commit
    Confirm -->|No| Unchanged
```

| Condition | Join behavior |
| --- | --- |
| Eligible selected URL | Copy the full record and retain its match rule. Skip identical URL and rule pairs. |
| New destination or uncertain match scope | Require per-URL verification. This covers fuzzy and transitive matches, unfamiliar auxiliary URLs, unsupported URI forms, and Default, Starts with, Regex and Never match rules. |
| Different passwords, access settings or password reprompt requirements | Require verification for affected new URLs. Keep the source even after verification. |
| Different HTTP authentication settings | Skip the URL transfer and keep the source. A broader rule can enable HTTP prompts on other hosts. |
| Source with TOTP or passkeys | Require separate URL verification. Only copy keys on request and with matching username, organization, collections and password reprompt settings. |
| Active TOTP | Copy at most one setup string into an empty TOTP slot. An exact match on the kept login can also qualify for source archive or removal with separate approval and all other checks passed. |
| Optional TOTP backups | Once the active field is filled, append each approved extra setup string verbatim. An exact value match in a hidden TOTP backup enables **Use existing backup**. Reuse requires a separate source archive approval and never authorizes removal. |
| Active passkey | Copy a single complete record into an empty `login.fido2Credentials` list. Check the passkey username if present. Require a matching [relying party ID](https://www.w3.org/TR/webauthn-3/#relying-party-identifier) on the original imported HTTPS sites of both logins, excluding Regex and Never rules. Websites copied in this or an earlier local join cannot qualify a credential. |
| Optional passkey backups | Serialize each selected record in full, including unknown properties. Reuse matching app-generated passkey backups. Block an individual backup if it lacks a nonblank `credentialId`, `rpId` or `keyValue`, or exceeds the field limit. |
| Passkey or backup source archive | Require separate approval per login, all passkeys and any TOTP copied as active or backed up, and all other retention checks passed. Reject stale approvals. A passkey source can never be removed. |
| Different notes or custom fields | Checked fields copy even for active sources. Skipping any field keeps that source active. Distinct notes require archive approval. Differences block removal. |
| Differences in password history or reprompt settings, attachments, a newer source, or an unknown modification date on either login | Preserve the source for review. |
| Untransferred, unsupported or conflicting URLs, or differences in unknown properties | Keep the affected sources and skip incompatible transfers. |
| Different folder or favorite status | Explain the difference and keep the main item's settings. |
| Ignored items | Leave untouched. |

Each backup uses a [hidden field (type 1)](https://github.com/bitwarden/clients/blob/main/libs/common/src/vault/enums/field-type.enum.ts) with a random suffix and a 3,600-byte UTF-8 limit to leave room for [encryption overhead](https://bitwarden.com/help/custom-fields/). Only hidden fields with the exact backup prefix and an eight-digit and four-digit lowercase hexadecimal suffix separated by a hyphen qualify as generated backups. The login comparison omits reveal controls and values for generated backups. The JSON comparison masks values by default. Backups use the same encryption as the rest of the export.

All field copies require the same URL, credential and source checks as archiving. Process checked fields in source order so changing archive approvals leaves copy names and counts stable. A skipped field keeps its source active even if another login supplies identical data. Compare names trimmed and case-insensitively. Reuse exact records. When a name is taken, try the incoming name trimmed with a suffix starting at ` (2)`. Reuse a matching numbered copy or take the first free name. Preserve every other property and leave both original records intact.

Preserve absent, null, empty and whitespace-only field names exactly. Compare these unnamed fields by their complete record so distinct values can coexist without assigning names.

A new field with a final name or value over 3,600 UTF-8 bytes blocks the source transfer. Check each source’s notes against the kept login’s 7,200-byte combined limit. If two sources fit separately but exceed the limit together, the second archive is blocked and its field copies remain. Withdrawing an approval clears any dependent approvals that would require additional notes. These thresholds leave space for encryption within [Bitwarden’s import limits](https://bitwarden.com/help/import-data/#field-length-limits).

The planner checks the kept login’s existing URL records, including unknown match rules. If the same address has conflicting rules, the preview counts the skipped transfer and shows its reason. Verifying a website cannot override the conflict.

The planner checks for extra item, login and URL properties before allowing archive or removal. It can transfer a complete URL record with extra properties when all selected copies agree. Revision checks, item details and archive sorting use the same timestamp parser. It requires a valid calendar date, time and zone, normalizes offsets to UTC and preserves fractional seconds beyond milliseconds. An unknown revision on either login keeps the source active.

Existing explicit Base domain rules cover supported destinations on the same registrable domain. An explicit Host rule covers matching origins with a Host or Exact rule. Group membership and matching passwords do not establish a site's identity. Using a website verification checkbox approves only that URL and match-rule pair. Archiving and removal both require separate retention checks and confirmation of the exact preview. Review any source metadata that would be lost.

## Vault state and undo

`App.tsx` holds the encrypted input until the vault opens. Closing a vault clears its session from React state. Each session keeps the original snapshot, current working snapshot, undo history and the exact snapshot saved by the last successful export. Each undo entry pairs the previous snapshot and active count with the confirmed join summary. **Progress** reads those entries directly, so later edits and rescans cannot change an earlier diagram. Export saves only the working vault.

```mermaid
flowchart TD
    Input["App.tsx<br/>Validated decrypted JSON"]
    subgraph State["jsonImportedContext.tsx · Application state"]
        Init["setDecryptedVault()<br/>Starts a session with empty history"]
        Original["originalVault<br/>Original decrypted snapshot"]
        Working["decryptedVault<br/>Current decrypted snapshot"]
        History["Undo history<br/>Previous snapshots, counts and join summaries"]
        Saved["lastExportedVault<br/>Snapshot recorded after successful export"]
        Commit["applyVaultChanges()<br/>Accepts a changed candidate for the current snapshot"]
        Init -->|Stores original| Original
        Init -->|Uses same initial snapshot| Working
        Working -->|Supplies current snapshot| Commit
        Commit -->|Pushes previous working snapshot| History
        Commit -->|Sets new working snapshot| Working
        History -->|"undoChange() pops and restores last snapshot"| Working
        Original -->|"resetVault() restores original and clears history"| Working
    end
    Input --> Init
    Original -->|Comparison only| Compare["VaultJsonDialog.tsx<br/>View and compare JSON"]
    Working -->|Current vault| Compare
    Working -->|Snapshot captured at submit| Export["ExportVaultDialog.tsx<br/>Encrypted export"]
    Export -->|Successful native save| Saved
    Saved -->|Compare against current snapshot| Close["main.tsx<br/>Confirms close when changes are unexported"]
    Working -->|Current snapshot and export status| Close
```

Original and working snapshots initially share an object reference. Joins create a new items array and modified item objects while sharing unchanged data. **Never mutate existing snapshot objects in place.** Undo restores the previous working snapshot. Reset restores the original and clears history. Each snapshot change refreshes the open duplicate view and resets expanded groups, revealed details and stale join dialogs. Search and sort preferences are preserved. Close protection compares the current snapshot with the last successful export, or with the original before the first save. A cancelled or failed save leaves that baseline intact.

## JSON comparison

**View JSON** opens the working copy from any vault tab. `VaultJsonDialog.tsx` serializes it on demand and skips the diff. Both JSON views are read-only and render up to 200 rows per page.

**Compare JSON** becomes available after a join. `workingCopy()` tracks original positions for each snapshot outside the exported data. The item lists, join menus, diagrams and JSON summary use the same import numbers when labels collide, including generated passkey options. The comparison pairs entries by import position before comparing lines within each changed item. Removed items retain their own rows, even when their text matches another login. It indexes the line ranges once and builds the masked and visible rows for the requested page. The original appears on the left, the working version on the right.

| Highlight | Meaning |
| --- | --- |
| Red | Removed JSON lines and identified removed item names. |
| Amber | Modified item names, even when the name itself is unchanged. |
| Green | Added JSON lines, such as transferred URLs. |

Ambiguous item identities are not guessed. The diff is computed before masking values, so hidden changes remain detectable. Item names and property names are visible by default. Original and modified line numbers stay global. Switching pages or toggling **Only changes** clears revealed values.

[`useReveal`](../src/components/shared/useReveal.ts) tracks visible fields by identifier. Each item dialog, expanded duplicate group and JSON page has its own reveal selection. **Reveal all** applies only to that selection's view. Select a value again to hide it, or press **Escape** to hide all revealed values. The app also masks them when the window loses focus or the page becomes hidden.

**All items** and **Archived** open a single [read-only dialog](../src/components/vault/ItemDetailsDialog.tsx) for the selected working item. [Item details](../src/lib/vault/itemDetails.ts) gives each credential and key backup an independent reveal control. **Reveal all** includes those values in this dialog. **Reveal JSON** replaces the field list with the selected item's complete JSON, rendered as plain text. Both views use the same masking controls. Hiding the JSON returns to masked fields. The group comparison continues to withhold keys and generated backup values.

## Import and export

1. The renderer reads the full file into memory and checks the encrypted JSON envelope. Only the JSON and password cross the bridge. The renderer never supplies a filesystem path.
2. The main process checks the calling window and frame, input types and password limits. Only one operation can run at a time. A fresh worker validates the envelope and key derivation parameters, authenticates both encrypted strings and checks the decrypted vault structure.
3. The renderer receives the complete decrypted vault so it can preserve unknown properties across edits. The SDK stays in the worker.
4. The export dialog checks [Bitwarden’s import limits](https://bitwarden.com/help/import-data/#file-limits) for item, folder and relationship counts. Exceeding a limit produces a warning and still allows a full backup. The worker checks nested record types on both import and export and encrypts a captured snapshot. The user chooses a new `.json` destination in Electron's native save dialog. The renderer records the snapshot as exported only after a successful save.

On import and export, an absent or null `archivedDate` means the item is unarchived. A supplied date must be a valid timestamp with a time zone. An empty string, an impossible calendar day or an invalid time produces an error with the item number. The app preserves valid timestamps, including fractional seconds and UTC offsets.

The file reader and worker reject duplicate JSON property names in the same object, including equivalent escaped names. Repeated field names on separate objects remain valid. The worker also checks each original numeric token before accepting a vault. It rejects non-finite results, integers outside the JavaScript safe range and decimals that would change when serialized. For example, an unquoted ID of `9007199254740993` would become `9007199254740992`. The same ID stored as a string is preserved. Errors omit the original value.

### Cryptography

The worker uses the open source [Bitwarden SDK](https://github.com/bitwarden/sdk-internal/tree/950fdceb9884ae3f23ee75c769ad7f23f2906ad0) Node WebAssembly bindings. `@bitwarden/sdk-internal` is an internal package pinned to an exact version. Recheck compatibility before upgrading. `PureCrypto` derives the key material and performs authenticated encryption and decryption. The worker expands the material using HKDF-Expand with SHA-256 and Bitwarden's `enc` and `mac` labels.

- Imports support password-protected exports with PBKDF2 or Argon2id and type-2 encrypted strings (AES-256-CBC with HMAC-SHA256).
- PBKDF2 allows up to 2 million iterations. Argon2id allows up to 256 MiB, 10 iterations, 8 lanes and 1,024 MiB-passes of combined cost.
- Exports use a fresh 16-byte salt, a random encrypted validation UUID and Argon2id with 32 MiB, 6 iterations and parallelism 4. Choose a non-blank password of at least 15 characters and at most 4,096 UTF-8 bytes.

## Security and limitations

- The renderer has no Node integration. Context isolation, the Chromium sandbox and web security stay enabled. The preload exposes four specific operations. The main process denies navigation, popups, downloads and all permission requests, including clipboard access.
- The custom protocol only serves packaged UI assets. A content security policy with `connect-src 'none'` and a session request filter block renderer network requests. There is no analytics or update client. These restrictions do not impose an OS firewall on the Electron main process or Node workers.
- The [Flatpak configuration](../.github/ci/electron-builder.yml#L34-L42) requests Wayland, fallback X11, shared IPC and graphics access. It omits network and home-directory permissions. File selection uses [desktop portals](https://docs.flatpak.org/en/latest/sandbox-permissions.html#portals). For other packages, use OS network controls if you need enforced isolation.
- **Open in Bitwarden** requires confirmation and opens the system browser at a fixed Bitwarden web vault URL with the selected UUID. The browser runs outside the app's network policy. Links are disabled in demos and for missing, invalid or repeated item IDs across the original export.
- Plaintext snapshots, passwords, undo history, diffs and IPC messages may be present in memory. The worker clears mutable key buffers and exits after each operation. JavaScript strings, garbage collection, swap and crash dumps prevent a guarantee of complete erasure.
- Normal saves sync an encrypted temporary file and hard-link it into place without overwriting. Choose a filesystem that supports hard links. Linux document portals grant access to the selected destination, so those saves use exclusive creation directly. If a save fails after creating the portal file, the app warns that it may be incomplete and asks you to save under a new name. It leaves the file in place because deleting it by name could remove a replacement. A crash can still leave an encrypted temporary file or an incomplete portal export. New files request mode `0600` on Unix. Windows uses the destination ACL.
- Changes stay local. Normal close requests protect unsaved work, but a forced quit, crash or shutdown can lose it. Keep the original backup and test with synthetic data before using real credentials.

## Releases

**Push a version tag to prepare a draft. Publish it yourself after review.** The [workflow](../.github/workflows/release.yml) uses GitHub’s [branch and tag filters](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpushbranchestagsbranches-ignoretags-ignore) to decide when to run.

| Trigger | Result |
| --- | --- |
| Pull request, push to `main` or **Run workflow** with default settings | Check the version, run tests, check types and build the UI on Linux, Windows and macOS. No draft is created. |
| **Run workflow** with **Build test installers** checked | Package each platform independently and upload test installers for seven days. Even when you select a tag, this creates no draft. |
| Create a local tag | Nothing runs until you push the tag to GitHub. |
| Push a `v*` tag | Check the tag and both npm version files, run the tests, build the installers and prepare a draft. A version mismatch stops the run before packaging. |
| Select **Publish release** in GitHub | Make the reviewed release and its downloads public. GitHub locks the published files and tag. |

This repository protects `v*` tags against updates and deletion. For a code change after tagging, choose a new version. GitHub’s [immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases) apply to releases published after the setting was enabled. Drafts remain editable. A prerelease version such as `v1.0.0-beta.1` creates a draft marked as a prerelease.

### Prepare a release

Start on `main` with a clean working tree. Choose a [patch, minor or major version](../README.md#github-actions-and-releases). For a patch release from `0.2.6`, run the following commands once.

```bash
npm version patch
git push --follow-tags origin main
```

1. [`npm version patch`](https://docs.npmjs.com/cli/v11/commands/npm-version/) updates [package.json](../package.json) and [package-lock.json](../package-lock.json), commits both files and creates the annotated Git tag `v0.2.7` locally with npm’s default settings.
2. [`git push --follow-tags`](https://git-scm.com/docs/git-push) pushes `main` and any missing annotated tags reachable from it. GitHub runs the branch checks and the tag build separately. The tag build prepares the draft.

This project distributes installers through GitHub Releases. [npm distribution tags](https://docs.npmjs.com/cli/v11/commands/npm-dist-tag/) such as `latest` and `beta` apply to packages published to the npm registry.

Wait for the **tag run** to finish. Open the draft from its summary or [GitHub Releases](https://github.com/vladimirzb/VaultDeduplicate/releases). Check the release notes, [test the exported file in an empty Bitwarden test vault](#test-an-export-in-bitwarden) using the packaged app and review the [third-party notices](../THIRD_PARTY_NOTICES.md), source coverage and signing status. Select **Publish release** when ready.

### If you pushed main without the tag

Run `git tag --points-at main` to check the latest commit. Use the version from that commit in place of `0.2.7`.

- If `v0.2.7` is listed, push it with `git push origin v0.2.7`. Skip the version bump.
- If you committed the version manually and never created the tag, confirm that `main` points to the release commit. Run `git tag v0.2.7 main`, then `git push origin v0.2.7`.

### What the tag run does

1. **Check the app version.** The tag must match `v<version>` in the tagged commit. The workflow checks both `package.json` and `package-lock.json`.
2. **Build and test.** Three runners install locked dependencies, run tests, check types and build the UI in parallel. Each installer includes the desktop TypeScript files, the JavaScript preload and the built UI. [electron-builder](https://www.electron.build/v26/docs/features/github-actions/) builds NSIS and MSI on Windows, Flatpak, DEB, RPM and AppImage on Ubuntu, and one universal DMG on `macos-26-intel`. The Mac job verifies both CPU architectures, the app signature and the disk image before uploading it. The build jobs use `--publish never` and have read-only repository access.
3. **Package the source.** A separate job archives the app commit, the pinned Bitwarden SDK source and npm inputs used by the frontend bundle. It includes the license, notices and a list of locked dependencies, including build tools.
4. **Prepare the draft.** Only this job can write to the repository. It checks for all seven installers and the source files, creates `SHA256SUMS.txt`, and confirms the tag still points to the tested commit. It uses [`gh release create --verify-tag --draft`](https://cli.github.com/manual/gh_release_create), uploads the files and verifies their SHA-256 hashes against GitHub’s records.

If an upload fails, [rerun the failed jobs](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs) from the original tag run. The workflow reuses the draft, skips matching files and refuses to update a published release. It stops before uploading if the draft’s Windows or macOS signing lines differ from the rebuilt packages. Verify the signatures and reconcile those lines before retrying. Other release notes stay intact.

Temporary [Actions artifacts](https://docs.github.com/en/actions/tutorials/store-and-share-data) expire after seven days. After that, rerun all jobs to rebuild them. The files attached to the release remain available.

## Further reading

[Bitwarden SDK](https://github.com/bitwarden/sdk-internal) · [Electron security guide](https://www.electronjs.org/docs/latest/tutorial/security) · [electron-builder](https://www.electron.build/) · [React](https://react.dev/) · [Mermaid](https://mermaid.js.org/)
