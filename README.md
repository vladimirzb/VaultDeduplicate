<p align="center">
  <img src="VaultDeduplicate/public/vault-deduplicate.svg" alt="Vault Deduplicate logo" width="112" height="112" />
</p>

<h1 align="center">Vault Deduplicate</h1>

<p align="center">Find, review and consolidate potential duplicate logins in Bitwarden vault exports.</p>

<p align="center">
  <a href="#installation-and-usage">Install and use</a> ·
  <a href="#try-the-demo">Try the demo</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#development-and-testing">Development</a>
</p>

A local-first desktop application built with **Tauri 2, Rust, React and TypeScript**.

Vault Deduplicate processes password-protected JSON exports locally. You can apply join instructions manually in Bitwarden or consolidate entries in a local working copy and export the result. The project uses [GPL-3.0-only](LICENSE). [Third-party notices](THIRD_PARTY_NOTICES.md) cover the bundled components and their upstream licenses.

> [!IMPORTANT]
> Independent project, not an official Bitwarden application. Duplicate detection is heuristic: similar domains and matching credentials do not prove that accounts belong together. Review every join and keep your original backup.

## Try the demo

Choose **Try app with dummy items** to open a fresh five-item vault. Open **Duplicates** to scan the vault, then expand **Demo main login** to compare the four related logins side by side. The demo uses reserved example domains and disables external item links.

![Expanded duplicate group showing the four demo logins side by side, with matching passwords and a TOTP badge on the protected login](docs/screenshots/duplicate-overview.png)

<details>
<summary>Walk through a local join, inspect the changes, and undo it</summary>

1. Choose **Join**. Select **Keep** on **Demo main login**, then **Join** on **Demo same-domain login** and **Demo protected login**. Leave **Demo similar-domain login** ignored for this walkthrough. If you select it, its two URLs each require verification.

   ![Choose items to join dialog with the main login kept and the same-domain and protected logins selected as sources](docs/screenshots/join-selection.png)

2. Choose **Review join**, then **Automatic join**. Review the URLs and removal candidate. Verify the protected login’s destination and match rule to include its URL. The preview now includes both source URLs with their Base domain rules. The protected login keeps its TOTP and stays in the vault.

   ![Automatic join summary before applying, with two URLs to add, one item to remove, and four vault items remaining](docs/screenshots/automatic-join-summary.png)

3. Confirm the plan, choose **Apply join locally**, and open **All items (4)**. The summary shows 5 original items, 4 current items, and 1 removed item.

   ![Modified vault showing one local change from five items to four, with Demo protected login still in the list](docs/screenshots/modified-vault.png)

4. Open **Compare JSON** to inspect the changes with sensitive values hidden. Close the comparison and choose **Undo** to restore all five items.

   ![Original and modified JSON side by side with the removed login named and sensitive values masked](docs/screenshots/json-comparison.png)

</details>

## Features

- Local decryption of password-protected Bitwarden JSON exports.
- Duplicate detection by exact username and matching or similar domains.
- Side-by-side item comparison, search, sorting and modification-date indicators.
- **Manual join:** copy selected URLs and open entries in the Bitwarden web vault.
- **Automatic join:** preview and apply approved changes to a local vault copy, with undo and reset.
- **Compare JSON:** inspect changes in a split diff with highlighted item names.
- **Encrypted export:** save the current working vault using a new export password and a new filename.
- **Demo vault:** try the workflow with synthetic entries and see how URL verification and protected items affect a join.
- **Close protection:** keep the session open or explicitly discard unexported changes.
- System light/dark theme, WebView zoom and middle-click autoscroll.

> [!NOTE]
> This README describes version 0.2.2 in the source tree. Check the release notes for installer availability. Test the complete workflow with synthetic data before using real credentials.

## Installation and usage

Published installers, when available, are listed on [GitHub Releases](https://github.com/vladimirzb/VaultDeduplicate/releases).

| Platform | Architecture | Packages |
| --- | --- | --- |
| Windows | x86-64 | NSIS `.exe`, `.msi` |
| Linux | x86-64 | `.flatpak`, `.deb`, `.rpm`, `.AppImage` |

Assets vary by release. Windows is configured with an offline WebView2 installer. Unsigned builds may trigger OS warnings.

To install the downloaded Flatpak for your user and launch it, run these commands from the download directory.

```bash
flatpak install --user ./Vault-Deduplicate-x86_64.flatpak
flatpak run io.github.vladimirzb.vaultdeduplicate
```

**NixOS:** run the AppImage using `appimage-run` (adjust the filename as needed):

```bash
cd ~/Downloads
chmod +x Vault-Deduplicate.AppImage
nix run nixpkgs#appimage-run -- ./Vault-Deduplicate.AppImage
```

1. Create a **password-protected encrypted JSON** export in Bitwarden. Vault Deduplicate accepts files up to 32 MiB.
2. Import the file, enter its password and open **View vault → Duplicates**.
3. Review a group, choose **Join**, select the main item and the source entries and URLs to consolidate.
4. Choose manual or automatic join. Verify each destination flagged for review, check its match rule, and confirm the intended changes.
5. For automatic joins, inspect **Compare JSON**, undo or reset as needed, then choose **Export vault**.

> [!WARNING]
> Bitwarden imports create new entries, not updates to existing ones. Importing a cleaned JSON into a populated vault can create duplicates. Test in a separate, empty test vault. A standard encrypted JSON export excludes attachment contents, trash and Sends. Individual exports also exclude organization-owned items. Keep independent backups of that data before migrating a vault. See Bitwarden's [export](https://bitwarden.com/help/export-your-data/) and [import](https://bitwarden.com/help/import-data/) documentation.

## Architecture

React manages the interface and editing session. TypeScript implements search, detection, joining and comparison. The Tauri setup in `lib.rs` registers the Rust commands and native plugins used through local IPC.

```mermaid
---
config:
  flowchart:
    nodeSpacing: 24
    rankSpacing: 28
---
flowchart TB
    User(["User"]) -->|Select file in WebView picker| Input[/"Password-protected Bitwarden JSON"/]
    Input -->|Pass selected file to import handler| Frontend

    subgraph Frontend["React / TypeScript WebView"]
        direction TB
        Read["App.tsx + openInBitwarden.ts<br/>Check size, parse JSON and validate envelope"]
        Prompt["App.tsx<br/>Enter the decryption password"]
        Validate["App.tsx + openInBitwarden.ts<br/>Validate plaintext and retain unknown fields"]
        subgraph Context["jsonImportedContext.tsx · Editing session"]
            State[("In-memory vault state<br/>Original and working vaults<br/>Undo history and last successful export")]
        end
        Demo["demoVault.ts<br/>Synthetic vault fixture"]
        Vault["VaultPage.tsx<br/>Vault browsing and review"]
        Export["ExportVaultDialog.tsx<br/>Capture snapshot and confirm password<br/>Call exportBitwarden() and record successful export"]
        Window["main.tsx<br/>WebView zoom and close confirmation"]

        Read -->|Store valid JSON and reset session| Prompt
        Prompt -->|"decryptBitwarden(vault, password)<br/>Receive plaintext via local IPC"| Validate
        Validate -->|Initialize snapshots and clear encrypted input| State
        Demo -->|App.tsx opens a demo session| State
        State -->|Supply session on View vault| Vault
        Vault -->|Open export dialog| Export
        State -.->|Unsaved change status| Window
    end

    API["Tauri JavaScript APIs<br/>invoke(), setZoom(), openUrl()<br/>onCloseRequested(), destroy()"]
    Frontend <-->|"openInBitwarden.ts<br/>Vault IPC wrappers and validated item URLs"| API

    subgraph Backend["Tauri / Rust backend"]
        direction TB
        subgraph Crypto["vault_crypto.rs · Vault cryptography"]
            direction LR
            Decrypt["Rust command · decrypt_vault<br/>Enforce import and KDF bounds<br/>Verify the key and decrypt"]
            Encrypt["Rust command · export_vault<br/>Choose path and encrypt<br/>Sync temporary file and persist without overwriting"]
        end
        Guard["Rust operation guard<br/>One decrypt or export at a time"]
        SDK["bitwarden-crypto · Rust library<br/>PinKey derivation and authenticated encryption"]
        subgraph Plugins["Tauri native plugins"]
            DialogPlugin["Dialog plugin<br/>blocking_save_file()"]
            OpenerPlugin["Opener plugin<br/>Launch external URL"]
        end
        Crypto -.->|Both commands acquire a permit| Guard
        Crypto -.->|Derive keys and encrypt or decrypt| SDK
        Crypto -.->|export_vault requests destination| DialogPlugin
    end

    API <-->|"Local IPC<br/>decrypt_vault · encrypted JSON + password ↔ plaintext<br/>export_vault · snapshot + password ↔ save result<br/>openUrl() · opener plugin"| Backend
    Backend -->|Dialog plugin shows| Dialog["Save dialog<br/>Native OS integration"]
    Backend -->|export_vault writes| Output[/"New encrypted JSON file"/]
    Backend -->|Opener plugin opens item| Browser["Bitwarden web vault<br/>External browser"]
```

The decryption command returns plaintext JSON to the WebView for analysis. Web-vault links open individual items in the browser without synchronizing local state.

### Technology stack

| Layer | Technologies |
| --- | --- |
| Desktop / native | Tauri 2, Rust, Serde, `bitwarden-crypto` 4.0.0 |
| Frontend | React 19, TypeScript, Vite |
| UI | shadcn/ui, Base UI, Tailwind CSS 4, Lucide |
| Analysis | `tldts` (domains), `diff` / jsdiff (JSON lines) |
| Distribution | GitHub Actions, Tauri bundler |

## Project structure

The application lives in the `VaultDeduplicate/` subdirectory.

```text
Repository root/
├── README.md
├── LICENSE / THIRD_PARTY_NOTICES.md
├── .github/workflows/release.yml
└── VaultDeduplicate/
    ├── package.json / package-lock.json
    ├── vite.config.ts / tsconfig.json / tsconfig.node.json
    ├── public/vault-deduplicate.svg        # Original icon source and favicon
    ├── tests/vault.test.mjs                # Synthetic regression tests
    ├── src/
    │   ├── main.tsx                         # Bootstrap, theme, zoom and close guard
    │   ├── App.tsx                          # Import, decrypt, navigation
    │   ├── App.css
    │   ├── context/
    │   │   └── jsonImportedContext.tsx      # Vault snapshots, export status and undo
    │   ├── pages/
    │   │   ├── VaultPage.tsx                # Items and session controls
    │   │   └── DuplicatesPage.tsx           # Detection results and comparisons
    │   ├── components/
    │   │   ├── dialogs/
    │   │   │   ├── JoinDuplicatesDialog.tsx # Manual and automatic join UI
    │   │   │   ├── CompareJsonDialog.tsx    # Split JSON diff
    │   │   │   └── ExportVaultDialog.tsx    # Encryption and save UI
    │   │   └── ui/                         # Reusable UI components
    │   └── lib/
    │       ├── autoScroll.ts               # Middle-click scrolling
    │       ├── openInBitwarden.ts          # Vault types, IPC and web-vault links
    │       ├── utils.ts                    # shadcn class name helper
    │       └── vault/
    │           ├── demoVault.ts            # Demo and test fixture
    │           ├── findDuplicates.ts       # Username and domain matching
    │           ├── joinDuplicates.ts       # Join plans and URL scope review
    │           ├── applyJoin.ts            # Immutable automatic join preparation
    │           └── searchVault.ts          # Shared item search
    └── src-tauri/
        ├── Cargo.toml / Cargo.lock
        ├── build.rs
        ├── tauri.conf.json                 # App identity, window and bundles
        ├── capabilities/default.json      # Native API permissions
        ├── icons/
        └── src/
            ├── main.rs                     # Native entry point
            ├── lib.rs                      # Tauri setup and native quit routing
            └── vault_crypto.rs             # Decrypt and reliably save encrypted exports
```

### File relationships

Arrows point from a source file to a runtime dependency. Both vault pages use `searchVault.ts` for filtering, and `CompareJsonDialog.tsx` uses jsdiff's `diffLines()`. Pages and dialogs read from `jsonImportedContext.tsx`, where the join dialog also submits new vault snapshots.

```mermaid
flowchart TB
    subgraph React["React source dependencies"]
        Main["main.tsx<br/>Bootstrap"]
        App["App.tsx<br/>Import and navigation"]
        Ctx["jsonImportedContext.tsx<br/>Vault state"]
        Vault["VaultPage.tsx<br/>Vault list and deferred duplicate view"]
        Dup["DuplicatesPage.tsx<br/>Duplicate review"]
        Join["JoinDuplicatesDialog.tsx<br/>Join review"]
        Compare["CompareJsonDialog.tsx<br/>JSON diff"]
        Export["ExportVaultDialog.tsx<br/>Native export request"]
        Demo["demoVault.ts<br/>Shared synthetic vault"]

        Main --> App
        Main -->|Mounts provider| Ctx
        App --> Vault & Demo
        Vault -->|First visit| Dup
        Vault --> Compare & Export
        Dup --> Join
    end
```

```mermaid
flowchart TB
    subgraph Logic["Vault logic dependencies"]
        View["VaultPage.tsx<br/>Deferred duplicate scan"]
        JoinUI["JoinDuplicatesDialog.tsx<br/>Join review"]
        Find["findDuplicates.ts<br/>Duplicate detection"]
        Apply["applyJoin.ts<br/>Automatic preview"]
        Plan["joinDuplicates.ts<br/>Join planning and URL scope"]

        View --> Find
        JoinUI --> Apply & Plan
        Apply -->|Regenerates plan| Plan
        Plan -->|Shares public/private suffix parsing| Find
    end
```

## Duplicate detection

`findDuplicates.ts` considers non-deleted login items (`type === 1`) with non-blank usernames. It groups them by the original, case-sensitive username and normalizes repeated URLs once per scan. The duplicate page defers its first scan until you open it, and closed groups defer rendering their comparison cards.

```mermaid
flowchart TD
    Working["Current decrypted vault<br/>Input snapshot"]
    subgraph Detection["findDuplicates.ts · Duplicate detection"]
        Group["Filter active logins with non-blank usernames<br/>Group by exact, case-sensitive username"]
        Normalize["Normalize each distinct URL in eligible groups<br/>tldts JavaScript library · parse()"]
        Pair["Compare each pair within a username group<br/>Prefer an exact domain match, otherwise use the best qualifying fuzzy match"]
        Connected["Record edges for matching pairs<br/>Keep connected components of at least two items"]
        Annotate["Add password status and TOTP/passkey indicators"]
        Group --> Normalize --> Pair --> Connected --> Annotate
    end
    Working --> Group
    Annotate --> Output["DuplicateGroup array<br/>Detection result supplied to DuplicatesPage.tsx"]
```

- **Exact match:** same registrable domain, e.g. `help.steampowered.com` and `store.steampowered.com`.
- **Fuzzy match:** the longest common contiguous substring of domain labels must be at least 5 characters and 35% of the shorter label, e.g. `steam` in `steampowered.com` and `steamcommunity.com`.
- **Normalization:** HTTP(S), including supported URLs without a scheme, with public/private suffix recognition. IPs, embedded credentials and unrecognized suffixes are excluded; Punycode labels are excluded from fuzzy matching.

Exact matches take priority across URL pairs. Connected components are transitive: A can match B and B can match C without A directly matching C. Password status is calculated after grouping, not used as the grouping criterion.

## Manual and automatic joining

`generateJoinPlan()` builds a read-only `JoinPlan` from the selected main item, source entries and URL indexes. In automatic mode, `prepareAutomaticJoin()` adds eligibility checks and returns an immutable result for preview.

```mermaid
flowchart TD
    Selection["JoinDuplicatesDialog.tsx<br/>User selects a main item, source items and URLs"]
    Plan["joinDuplicates.ts<br/>generateJoinPlan() returns proposed URLs and warnings"]
    Mode{"JoinDuplicatesDialog.tsx<br/>Mode selected by the user"}
    Scope["Verify each flagged destination<br/>Review match rules, domain and access"]
    Manual["Manual review<br/>Copy eligible and verified URLs"]
    Online["Bitwarden web vault<br/>User edits and tests the entry, then decides whether to delete sources"]
    Prepare["applyJoin.ts<br/>prepareAutomaticJoin() builds an immutable candidate"]
    Preview["JoinDuplicatesDialog.tsx<br/>Shows added/skipped URLs and removed/retained sources"]
    Confirm{"Confirmed exact preview,<br/>with changes and current snapshot?"}
    Commit["jsonImportedContext.tsx<br/>applyVaultChanges() checks snapshot identity and records undo"]
    Unchanged["Application state<br/>Working vault stays as-is"]

    Selection --> Plan --> Scope --> Mode
    Mode -->|Manual| Manual --> Online
    Mode -->|Automatic| Prepare --> Preview --> Confirm
    Preview -->|URL verification changes| Prepare
    Confirm -->|Yes| Commit
    Confirm -->|No| Unchanged
```

| Condition | Automatic join behavior |
| --- | --- |
| Eligible selected URL | Copy the full record and retain its match rule. Skip identical URL and rule pairs. |
| New destination or uncertain match scope | Require per-URL verification. This covers fuzzy and transitive matches, unfamiliar auxiliary URLs, unsupported URI forms, and Default, Starts with, Regex and Never match rules. |
| Credential or organization differences; source TOTP/passkeys | Require verification for affected new URLs; preserve the source even after verification. |
| Different notes, fields, history, reprompt; attachments or newer source revision | Preserve the source for review. |
| Untransferred, unsupported or conflicting URLs; differing unknown properties | Preserve affected sources when detected; skip incompatible transfers. |
| Different folder or favorite status | Inform the user; retain the main item's settings. |
| Ignored items | Leave untouched. |

Automatic joining transfers URL records. Existing explicit Base domain rules cover supported destinations on the same registrable domain. An explicit Host rule covers matching origins with a Host or Exact rule. Group membership and matching passwords do not establish a site's identity. Using a verification checkbox approves only that URL and match-rule pair. Source removal still requires separate retention checks and confirmation of the exact preview. Review any source metadata that would be lost.

## Vault state and undo

`jsonImportedContext.tsx` stores the encrypted input until decryption succeeds. Each session keeps the original snapshot, current working snapshot, undo history and the exact snapshot saved by the last successful export.

```mermaid
flowchart TD
    Input["App.tsx<br/>Validated decrypted JSON or demo snapshot"]
    subgraph State["jsonImportedContext.tsx · Application state"]
        Init["setDecryptedVault()<br/>Starts a session with empty history"]
        Original["originalVault<br/>Original decrypted snapshot"]
        Working["decryptedVault<br/>Current decrypted snapshot"]
        History["Undo history<br/>Previous working snapshots"]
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
    Original -->|Original side| Compare["CompareJsonDialog.tsx<br/>Read-only JSON diff"]
    Working -->|Working side| Compare
    Working -->|Snapshot captured at submit| Export["ExportVaultDialog.tsx<br/>Encrypted export"]
    Export -->|Successful native save| Saved
    Saved -->|Compare against current snapshot| Close["main.tsx<br/>Confirms close when changes are unexported"]
    Working -->|Current snapshot and export status| Close
```

Original and working snapshots initially share an object reference. Joins create a new items array and modified item objects while sharing unchanged data. **Never mutate existing snapshot objects in place.** Undo restores the previous working snapshot; reset restores the original and clears history. Each snapshot change refreshes the open duplicate view and resets expanded groups, revealed details and stale join dialogs. Search and sort preferences are preserved. Close protection compares the current snapshot with the last successful export, or with the original before the first save. A cancelled or failed save leaves that baseline intact.

## JSON comparison and encrypted export

`CompareJsonDialog.tsx` matches entries using object identity or unique Bitwarden IDs, then uses `diffLines()` to compare the full serialized JSON. The original appears on the left, the working version on the right.

| Highlight | Meaning |
| --- | --- |
| Red | Removed JSON lines and identified removed item names. |
| Amber | Modified item names, even when the name itself is unchanged. |
| Green | Added JSON lines, such as transferred URLs. |

Ambiguous item identities are not guessed. The diff is computed before masking values, so hidden changes remain detectable. Item names and property names are visible by default; **Reveal JSON values** exposes sensitive data. The comparison is read-only.

### Import and export sequence

#### Import

```mermaid
sequenceDiagram
    actor User as User
    participant App as App.tsx<br/>Import UI
    participant State as jsonImportedContext.tsx
    participant Bridge as openInBitwarden.ts
    participant Crypto as vault_crypto.rs

    User->>App: Select encrypted JSON file
    App->>Bridge: Check file size and read, parse and validate envelope
    Bridge-->>App: Validated encrypted JSON
    App->>State: Store envelope and clear session
    User->>App: Enter export password and request decryption
    App->>Bridge: decryptBitwarden(envelope, password)
    Bridge->>Crypto: invoke(decrypt_vault) over local IPC
    Crypto-->>Bridge: Decrypted JSON
    Bridge-->>App: Decrypted JSON
    App->>Bridge: Validate nested vault fields and preserve unknown data
    App->>State: Initialize snapshots and clear encrypted input
```

#### Export

```mermaid
sequenceDiagram
    actor User as User
    participant State as jsonImportedContext.tsx
    participant Export as ExportVaultDialog.tsx
    participant Bridge as openInBitwarden.ts
    participant Crypto as vault_crypto.rs
    participant Save as Native Save dialog<br/>Tauri dialog plugin
    participant Disk as Local filesystem

    User->>Export: Submit a confirmed export password
    State-->>Export: Working snapshot at submit
    Export->>Bridge: exportBitwarden(snapshot, password)
    Bridge->>Crypto: invoke(export_vault) over local IPC
    Crypto->>Crypto: Enforce password bounds and acquire single-flight permit
    Crypto->>Save: blocking_save_file() asks for a destination
    Save-->>Crypto: Selected path or cancellation
    alt Valid .json destination
        Crypto->>Crypto: Encrypt the captured vault
        Crypto->>Disk: Write and sync encrypted temporary file
        Crypto->>Disk: Commit without replacing an existing path
        Disk-->>Crypto: Save result
        Crypto-->>Bridge: Success or error
        Bridge-->>Export: Save result
        opt Successful save
            Export->>State: Record the captured snapshot as exported
        end
    else Cancelled or invalid destination
        Crypto-->>Bridge: Cancellation or validation error
        Bridge-->>Export: Leave the export baseline unchanged
    end
```

The import path shows successful decryption and validation. Export writes a file only after successful encryption and envelope validation.

### Cryptography

`vault_crypto.rs` validates password-protected envelopes and KDF limits, derives a `PinKey`, decrypts the validation value and parses the authenticated payload. Import supports PBKDF2 and Argon2id with type-2 encrypted strings (AES-256-CBC + HMAC-SHA256).

The import budget is 32 MiB. PBKDF2 is capped at 2 million iterations. Argon2id is capped at 256 MiB, 10 iterations, 8 lanes and 1,024 MiB-passes of combined memory and iteration cost. Exports above these bounds need to be regenerated with supported KDF settings.

Export uses the same Bitwarden library with a fresh random salt and Argon2id (32 MiB, 6 iterations, parallelism 4). Rust serializes the full working vault and requires a non-blank export password of at least 15 characters and at most 4,096 UTF-8 bytes. Only one decrypt or export command runs at a time. The WebView receives a save result and has no direct file-write capability.

## Security and limitations

- Vault data is processed locally. Production CSP restricts connections to the local Tauri IPC endpoint. The operating system and application bundle do not enforce network isolation. Opening an item uses the external browser.
- Decrypted snapshots, undo history, diff strings and IPC payloads may contain plaintext in memory. Rust zeroizes selected buffers. Masking in the interface cannot guarantee memory erasure. Clear your operating system's clipboard history if it has retained a copied URL with sensitive parameters.
- Local changes never update the online vault. Check live data before applying manual instructions.
- Native saves write and sync an encrypted temporary file in the destination directory, then persist it without overwriting. Unix files are created with mode `0600`. Windows access is governed by the destination ACL. Interruption can leave an encrypted `.vault-deduplicate-*.tmp` file. Filesystem support for no-clobber persistence can vary.
- Normal window close and app quit protect unexported changes. A forced quit, crash or system shutdown can still lose session data.
- A separate Bitwarden-client round trip is a release verification item. Keep your original backup and test with synthetic data before using real credentials.

## Development and testing

Install [Tauri 2 platform prerequisites](https://v2.tauri.app/start/prerequisites/), Node.js 24.22.2, and Rust 1.99.1 with rustfmt to match CI.

On NixOS, enter a shell with `pkg-config` and the WebKitGTK 4.1 development package before running the commands below. The package also supplies the GTK and GLib development dependencies.

```bash
nix-shell -p pkg-config webkitgtk_4_1
```

```bash
cd VaultDeduplicate
npm ci
npm test
npm run build
cd src-tauri
cargo fmt --check
cargo check --locked
cargo test --locked --lib
cd ..
npm run tauri dev -- -- --locked
```

Use `npm run tauri build -- -- --locked` to package for the current platform. Vite alone cannot run the native commands. Keep the lockfiles in sync when dependencies change.

### Independent Bitwarden round trip

1. In a dedicated Bitwarden test account, create synthetic logins, custom fields, a folder, a secure note, and other supported items you want to verify. Use reserved domains and fictional credentials. Export a password-protected JSON file.
2. Import it into Vault Deduplicate. Check the initial counts, make a known change, and export to a new file with a different password.
3. Import the result into a separate empty Bitwarden test vault. Verify the expected surviving names, folder assignments, URI strings and match rules, notes, custom fields, and any authentication metadata covered by the fixture. Compare fields and counts with the expected fixture and retain the original test backup.
4. On each target platform, also exercise cancellation, existing destinations, closing with unsaved work, and keyboard navigation through the packaged dialogs.

The automated tests use shared synthetic vault entries and a fixed PBKDF2 fixture generated independently of the application's Rust code. They cover import validation, join scope, preservation, snapshot tracking, KDF bounds and no-clobber saves. The independent Bitwarden account test is separate from those checks.

## Contributing and security reports

Include your platform, WebView version and steps to reproduce with the demo or a synthetic vault. Run the frontend and Rust checks before opening a pull request. Keep fixtures synthetic and preserve unknown vault fields. Never attach vault exports, passwords, logs containing secrets, or signing material to issues.

Use [GitHub private vulnerability reporting](https://github.com/vladimirzb/VaultDeduplicate/security/advisories/new) for security issues when enabled. If it is unavailable, ask a maintainer for a private reporting channel without including vulnerability details in a public issue.

## Releases

One [GitHub Actions workflow](.github/workflows/release.yml) handles testing and draft releases. On pull requests and manual runs, it tests Linux and Windows. Each push to `main` tests and builds installers for Linux and Windows and packages the source and license inventory. When those jobs pass, the workflow attaches the installers, source archive, locked dependency inventory, and SHA-256 checksums to a draft for the pushed commit. Open GitHub Releases to review and publish it.

Drafts use `build-v<version>-<commit>` so multiple commits can share an app version and have separate drafts. GitHub creates the draft's tag when you publish it. You can also push a `v` tag that matches the app version to prepare a draft for that tag. The Tauri installer jobs pin Rust and Node and use `npm ci` and Cargo's `--locked`.

The Flatpak job builds the pushed commit offline in the GNOME 51 SDK using dependencies from the npm and Cargo lockfiles. Tauri creates a Debian package inside the SDK. Flatpak Builder unpacks its executable, launcher, icons, AppStream metadata and license notices into `/app`. See the [Flatpak manifest](packaging/flatpak/io.github.vladimirzb.vaultdeduplicate.yml) and [Tauri's open-source Flatpak guide](https://v2.tauri.app/distribute/flatpak/).

```mermaid
flowchart TD
    CI["Pull request or manual run"]
    Tests["Test Linux and Windows"]
    Release["Push to main or push a matching version tag"]
    Linux["Ubuntu runner · Linux x64<br/>DEB, RPM and AppImage"]
    Flatpak["GNOME SDK · Linux x64<br/>Build DEB, then package Flatpak"]
    Windows["Windows runner · Windows x64<br/>NSIS EXE and MSI"]
    Source["Source archive<br/>Commit files, locked Cargo source<br/>and published npm bundle inputs"]
    Draft["Create the draft<br/>Attach artifacts and SHA-256 sums"]
    Review["Maintainer<br/>Review installers, notices and source before publication"]

    CI --> Tests
    Release --> Linux & Windows & Flatpak & Source
    Linux & Windows & Flatpak & Source --> Draft
    Draft --> Review
```

Version 0.2.2 is aligned in `package.json`, `Cargo.toml` and `tauri.conf.json`. The historical `v0.1.0` tag points to its original commit.

Review the [third-party notices](THIRD_PARTY_NOTICES.md) and the actual contents of each packaged installer. The build bundles the GPL text and frontend notices, and stages the pinned Cargo sources and published npm inputs alongside the installers. Before distribution, verify any additional native notices and source obligations, including AppImage libraries and the WebView2 offline installer. Verify that the release provides the complete Corresponding Source and build instructions required under GPLv3, including any preferred source omitted by upstream npm packages.

The draft checksums support download verification. Configure publisher signing before distributing stable installers. Consider release provenance attestations and a per-artifact SBOM alongside the locked dependency inventory.

## References

[Bitwarden SDK](https://github.com/bitwarden/sdk-internal) · [Tauri 2](https://v2.tauri.app/) · [React](https://react.dev/) · [Mermaid](https://mermaid.js.org/)
