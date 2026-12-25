<h1 align="center">
  <img src="public/vault-deduplicate.svg" alt="" width="44" height="44" align="absmiddle" />
  Vault Deduplicate
</h1>

<p align="center">
  <strong>Find and merge duplicate Bitwarden logins on your device.</strong><br />
  Choose what to keep, review each change and save a new encrypted copy.
</p>

<p align="center">
  <a href="https://github.com/vladimirzb/VaultDeduplicate/releases"><strong>Download for Linux, Windows or macOS</strong></a>
  &nbsp;·&nbsp; <a href="#installation">Installation</a>
  &nbsp;·&nbsp; <a href="#try-the-demo">Try the demo</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="showAnimations/field-flow.png" />
    <img src="showAnimations/field-flow.gif" width="960" alt="Three logins share a username and have related domains. After review, one login holds all three URLs, two copied fields, three passkey backups and a TOTP backup. Both originals are archived." />
  </picture>
</p>

<p align="center">
  <a href="#review-your-vault">Review your vault</a> &nbsp;·&nbsp;
  <a href="#why-a-login-stays">Join safeguards</a> &nbsp;·&nbsp;
  <a href="#save-a-new-encrypted-copy">Export</a> &nbsp;·&nbsp;
  <a href="#privacy">Privacy</a> &nbsp;·&nbsp;
  <a href="#development">Development</a>
</p>

## Try the demo

Explore a sample vault without opening your own export. The app fills in the demo password.

1. Choose **Try the demo vault** → **Everyday duplicates** → **Unlock vault**.
2. Open **Duplicates** and expand **Demo main login** to compare four logins side by side.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/comparison-light.png" />
    <img src="docs/screenshots/demo-preview.png" alt="Four demo logins share a password. Demo protected login has one passkey and the second of two distinct TOTP keys. Passwords and notes are masked." />
  </picture>
</p>

All four passwords match, but **Key 1** and **Key 2** identify different two-factor keys (TOTP). *Demo protected login* also has a passkey. The comparison shows key counts and labels while keeping the values hidden.

### Demo walkthroughs

<details>
<summary><strong>Compare only the differences</strong></summary>

| Choose the built-in demo | Unlock the sample file |
| :---: | :---: |
| [![Opening screen with Try the demo vault below the file picker](docs/screenshots/open-vault.png)](docs/screenshots/open-vault.png) | [![Unlock screen with Everyday duplicates selected, Multiple passkeys available and the password masked](docs/screenshots/unlock-demo.png)](docs/screenshots/unlock-demo.png) |

**All items** contains four logins and a secure note. In **Duplicates**, turn on **Only differences** to hide matching columns. **Additional data** shows why *Demo protected login* needs review without revealing the extra information.

![Filtered comparison showing websites, TOTP keys, passkey counts, additional data and modification dates](docs/screenshots/duplicate-overview.png)

</details>

<details>
<summary><strong>Join duplicates, archive one login and undo</strong></summary>

**1. Choose the login to keep**

Select **Join** and choose **Keep** beside *Demo main login*. Check *Demo same-domain login* and *Demo protected login*. Leave *Demo similar-domain login* unchecked. Use the indented checkboxes to choose individual websites.

Hover over the ⓘ beside **Extra fields won’t transfer** or focus it with **Tab**. The demo shows that the kept login lacks `item.syntheticMetadata`. The tooltip lists field names and hides their values.

![Join selection with one login to keep, two joining and one ignored](docs/screenshots/join-selection.png)

**2. Verify the websites and review the archive**

Select **Review join**. On **Verify access**, **Automatic** is selected by default. Check both sample URLs and their autofill rules. Key transfers are off by default.

| Verify the destinations | Confirm the local changes |
| --- | --- |
| Set *Demo same-domain login* to **Use as active TOTP** and leave *Demo protected login* unchanged. Choose **Review changes**. | Leave **Archive duplicates** selected. Verify the key’s source and check **Archive Demo same-domain login**. The warning explains why *Demo protected login* stays active. |
| [![Verify access showing two checked websites and Demo same-domain login selected as the active TOTP source](docs/screenshots/join-verification.png)](docs/screenshots/join-verification.png) | [![Confirmation shows two URLs to add, one login to archive, the protected login kept active and zero removals](docs/screenshots/automatic-join-summary.png)](docs/screenshots/automatic-join-summary.png) |

**3. Check that all five items are still there**

Confirm the review, choose **Apply join locally** and open **All items**. The same-domain login now has an **Archived** badge. It keeps its original key, the main login has a copy and the protected login keeps its own key.

| Before · 5 active | After · 4 active and 1 archived |
| :---: | :---: |
| [![Original demo vault with four logins and one secure note](docs/screenshots/all-items.png)](docs/screenshots/all-items.png) | [![All five items with the same-domain login marked Archived and the protected login still active](docs/screenshots/modified-vault.png)](docs/screenshots/modified-vault.png) |

**4. Inspect the changes and undo**

Open **Compare JSON**. The main login and the archived login appear under **Modified items**. The comparison hides sensitive values by default.

![Original and modified JSON side by side with item names visible and sensitive values masked](docs/screenshots/json-comparison.png)

Close the comparison and choose **Undo** to reverse the join. The same-domain login becomes active again and all four logins reappear in the duplicate group.

</details>

<details>
<summary><strong>Choose an active passkey or save a hidden backup</strong></summary>

1. In **Everyday duplicates**, keep *Demo main login*. Join *Demo same-domain login* and *Demo protected login*. Choose **Review join** and verify both URLs.
2. Under **Two-factor keys (TOTP)**, choose **Use as active TOTP** for *Demo same-domain login* and **Save as hidden field** for *Demo protected login*.
3. Under **Passkeys**, choose **Use as active passkey** for *Demo protected login*. Choose **Review changes**. The preview shows one active passkey and one hidden TOTP field. The extra metadata on *Demo protected login* keeps it active.

![Passkey menu with Leave unchanged, Use as active passkey and Save as hidden field available for Demo protected login](docs/screenshots/passkey-actions.png)

Choose **Back** and change the passkey to **Save as hidden field**. Review again. The kept login now gets two hidden fields and no active passkey. **Details** shows the field names.

![Verify access with a TOTP backup and a passkey backup selected for Demo protected login, with all key values hidden](docs/screenshots/key-backups.png)

To try archiving a backup source, start a fresh join. Keep *Demo protected login*, join *Demo same-domain login* and verify its website. Select **Save as hidden field** → **Review changes** → **Archive Demo same-domain login**. The archived login keeps its original TOTP key. The protected login keeps its active key and gets a hidden copy of the other key.

</details>

<details>
<summary><strong>Preview a manual join without changing the vault</strong></summary>

Keep *Demo main login* and check both logins marked **TOTP**. Choose **Review join** → **Manual**. Verify both sample websites and choose **Review changes**. The app lists each URL and match rule. Both sources must stay active because they hold two-factor keys.

![Manual review with two URLs ready to copy, no archive candidates and two logins to keep for review](docs/screenshots/manual-join.png)

Choose **Done** to close the review. Your working copy stays unchanged.

</details>

<details>
<summary><strong>Multiple passkeys · Back up four passkeys and a TOTP key</strong></summary>

This second sample has **five passkeys across four logins**. The goal is to keep one active passkey, back up the other four and archive the three original logins.

**1. Select the sources**

Choose **Try the demo vault** → **Multiple passkeys** → **Unlock vault**. In **Duplicates**, expand the group and select **Join**. Keep *Main account* and check *Work laptop*, *Personal phone* and *Travel tablet*. The tablet shows **2 custom fields** beside its passkey without revealing names or values.

![Join selection showing two custom fields and a passkey beside Travel tablet](docs/screenshots/passkey-selection.png)

**2. Choose what to copy**

Select **Review join**. Check each address and match rule, then click either one to verify it.

- **TOTP and passkeys** · Choose **Save as hidden field** for the phone’s TOTP and all four source passkeys. **Use as active passkey** is disabled because *Main account* already has one.
- **Custom fields** · Leave *Travel tablet* set to **Copy only if archived**.

![Verify access with separate columns for URLs, TOTP, custom fields and passkeys. The custom field menu for Travel tablet shows all three choices.](docs/screenshots/custom-field-options.png)

**3. Preview the archive**

Choose **Review changes**. Under **Key backups**, check that *Main account* will receive five hidden fields. Its existing passkey and active TOTP stay unchanged.

Under **Original logins**, check **Archive Work laptop** and **Archive Personal phone**. Expand **Join diagram**. The dashed arrows lead to **Archive**. The tablet stays active while *Main account* receives its website and a passkey backup.

![Join diagram showing both numbered passkeys from Work laptop being backed up, Work laptop and Personal phone going to Archive, and Travel tablet staying active](docs/screenshots/join-diagram.png)

Check **Archive Travel tablet**. Its arrow to *Main account* now includes notes and two custom fields. The archived tablet keeps the originals.

![Confirmation showing five key backups, the tablet’s note and two custom fields to copy, and three logins to archive](docs/screenshots/passkey-review.png)

**4. Check the result**

Confirm and choose **Apply join locally**. Open **Progress** to see the completed join, even though the group has disappeared from **Duplicates**.

![Progress showing four active logins reduced to one, all three sources archived and the keys, notes and custom fields copied to Main account](docs/screenshots/progress.png)

Open **Archived** to check the three original logins. *Travel tablet* still has its passkey and two custom fields.

![Archived tab listing Work laptop, Personal phone and Travel tablet with their key indicators, custom field count and archive dates](docs/screenshots/archived.png)

Select *Travel tablet* to inspect the archived original. Close the dialog and open *Main account* in **All items**. Its **7 custom fields** include two copied fields and five key backups. Each backup has its own eye icon.

| Archived · Travel tablet | All items · Main account |
| :---: | :---: |
| ![Archived Travel tablet with its archive date, passkey, masked notes and two custom fields](docs/screenshots/archived-details.png) | ![Main account showing four websites, two copied fields, a TOTP backup and four passkey backups with sensitive values masked](docs/screenshots/joined-details.png) |

Close the dialog and choose **Undo** to restore the original logins and counts.

</details>

## Installation

Choose an installer from [GitHub Releases](https://github.com/vladimirzb/VaultDeduplicate/releases). Available packages vary by release.

| Platform | Recommended download | Other options |
| --- | --- | --- |
| **Linux** · x64 | Flatpak (`.flatpak`) | `.deb` for Debian or Ubuntu, `.rpm` for Fedora, or `.AppImage` |
| **Windows** · x64 | Setup (`-setup.exe`) | `.msi` for managed installations |
| **macOS** · Apple silicon and Intel | Universal disk image (`-macOS-universal.dmg`) | — |

- **Linux** · We recommend Flatpak. Its [sandbox](https://docs.flatpak.org/en/latest/sandbox-permissions.html) blocks direct network access by default. You can open and save files without granting access to your entire home folder.
- **macOS** · Open the disk image and drag **Vault Deduplicate** into **Applications**. [Gatekeeper](https://support.apple.com/en-us/102445) may block previews without Apple notarization.
- **Windows and macOS** · Check the release notes for signing status. Windows may warn about unsigned installers. Use the demo vault when testing preview builds.

<details>
<summary><strong>Install and launch the Flatpak</strong></summary>

[Set up Flatpak and Flathub](https://flatpak.org/setup/), then run these commands from the folder containing the downloaded bundle.

```bash
flatpak install --user ./Vault-Deduplicate-x86_64.flatpak
flatpak run io.github.vladimirzb.vaultdeduplicate
```

Flatpak may download the required runtime during installation. You can then launch **Vault Deduplicate** from your applications menu.

</details>

<details>
<summary><strong>Run the AppImage</strong></summary>

To run the AppImage, open its properties in your file manager, allow it to run as a program and double-click it.

</details>

<details>
<summary><strong>Verify a download</strong></summary>

Compare the file’s SHA-256 hash with its entry in the release’s `SHA256SUMS.txt`. Replace `filename` with the name of the downloaded file.

| Platform | Command |
| --- | --- |
| Linux | `sha256sum "filename"` |
| Windows PowerShell | `Get-FileHash "filename" -Algorithm SHA256` |
| macOS | `shasum -a 256 "filename"` |

A matching hash checks file integrity. It cannot establish who published the file. Unsigned builds may trigger an operating system warning.

</details>

## Review your vault

**Keep your original export.** Automatic joins change a local copy. [Importing it into Bitwarden](#save-a-new-encrypted-copy) adds entries and can create more duplicates.

### Open a password-protected export

1. In Bitwarden, choose [`.json (Encrypted)` → **Password protected**](https://bitwarden.com/help/encrypted-export/). Account-restricted exports are unsupported.
2. Drag the file into Vault Deduplicate or select **Choose file**.
3. Enter the export password and select **Unlock vault**.

The app processes the entire file in memory, so large vaults may need more time and RAM. It checks the vault structure and archive dates on open and before saving. An invalid date error identifies the item by number without exposing its contents.

### Compare and join logins

Open **Duplicates** to search and sort potential matches. The [scanner](docs/development.md#duplicate-detection) groups active logins by **exact username** (including case) and **identical or similar domains**. It compares passwords afterward. Archived and deleted logins stay in the file and are excluded from joins.

1. **Select** · Choose **Join**, then **Keep** beside one login. Check the sources and URLs to transfer. **Change** clears the selection so you can pick a different main login.
2. **Verify** · Choose **Review join** and select a method below. Check each full address and autofill rule, even when passwords match. Click the checkbox, URL or match rule to verify it. The app skips unverified URLs.
3. **Confirm** · Choose **Review changes**. Check active credentials and **Key backups** separately. Under **Original logins**, review which notes and fields the app will copy and what happens to each source.

| Method | How to apply the changes |
| --- | --- |
| **Automatic** (default) | Choose which URLs, TOTP keys, passkeys and custom fields to copy. Review each source and select **Apply join locally** to update the working copy. |
| **Manual** | Use the checklist to edit your login in Bitwarden. Copy each approved URL, set its match rule and review **Archive candidates** yourself. |

Expand the URL count for full addresses and match rules. **Details** shows modification dates, ignored logins and backup field names.

<details>
<summary><strong>Switching from automatic to manual review</strong></summary>

The manual checklist uses the main login in the original export. If you copied one of two new URLs locally and then verify both URLs in manual review, the checklist still shows both. The online login hasn’t changed.

</details>

> [!IMPORTANT]
> Before archiving or deleting a source in Bitwarden, save and test the main login. Check the source for attachments and edits made since the export. If either login has changed online, start with a fresh export.

### Choose what happens to the originals

For automatic joins, **After joining** offers three choices when a source passes the [join safeguards](#why-a-login-stays).

| Choice | What happens to each eligible source |
| --- | --- |
| **Archive duplicates** (default) | The complete login stays in **All items** and the encrypted export. Future duplicate scans skip it. |
| **Keep duplicates active** | The main login receives approved copies. The original remains active and can appear in future scans. |
| **Remove duplicates from export** | The new file omits the entire source login. This never deletes fields from the kept login. |

[Bitwarden Archive](https://bitwarden.com/help/managing-items/#archive) requires a paid plan and keeps archived items out of normal search and autofill. If your plan lacks Archive, choose **Keep duplicates active**.

The preview distinguishes newly archived items from the total archived. **Back** preserves **Keep duplicates active** and clears removal choices. If you want to remove a source, select that option again and confirm the updated preview.

#### Read the join diagram

The diagram updates as you change approvals and shows up to four sources per page.

- **Solid arrows** show what the app will copy. A shield marks TOTP, a key marks passkeys and a list marks custom fields. Passkey numbers match **Verify access**. A **Shared URL** appears on each contributing login, but the kept login receives it once.
- **Blue dashed arrows** lead to **Archive**. The complete source stays in the export.
- **Red dashed arrows** lead to **Remove from export**. Check below the diagram for details that would disappear with the source and those already on the kept login. Different notes or custom fields block removal.
- **Nothing copied** means the source adds no new data. Check its status to see what happens to the original.

<details>
<summary><strong>Example of a removed login and a protected login</strong></summary>

In this demo, *Demo main login* receives a URL and the active TOTP key from *Demo same-domain login*. The notes already match. Removing the duplicate excludes its name, item ID and modification date from the new export. *Demo protected login* stays active.

![Progress showing a red removal arrow for Demo same-domain login, a separate transfer to Demo main login and Demo protected login remaining active](docs/screenshots/removed-login.png)

</details>

### Why a login stays

Both join previews explain why a login stays active. When names are blank or look identical, the diagram and passkey menus add an item number. That number stays with the login throughout the session, even after removals. Paste the full label into search to find it.

| What the app finds | What happens |
| --- | --- |
| Unverified URL | The app skips it until you check the destination and match rule. |
| Conflicting match rules for one URL or different [HTTP authentication settings](https://bitwarden.com/help/basic-auth-autofill/) | The app blocks the transfer and keeps the source. Verifying the URL cannot override the conflict. |
| Newer source, missing or invalid date, or missing time zone | The source stays active so you can check which login is current. |
| Missing or repeated ID on either login | **Open in Bitwarden** is unavailable for the affected login. Manual review excludes the source from **Archive candidates**. |
| Local edits to a source | Manual review skips its transfers. Use **Undo** or open a fresh export. |
| TOTP key | Removal requires an exact match with the final active key, approval for that login and all other safety checks. A backup alone never allows removal. |
| Passkeys | Copy every passkey as active or as a backup, then approve archiving separately. The app never removes a login with passkeys. |
| Different notes or custom fields | The app blocks removal. Choose how to copy fields in **Verify access**. Notes copy only when you approve archiving. |
| Other data the join can’t preserve | The source stays active, even if you back up every key. |

### Copy fields and keys

Automatic joins leave keys unchanged by default. Choose what to copy in **Verify access**. The kept login’s existing active keys are never overwritten.

<details>
<summary><strong>Notes and custom fields</strong></summary>

Verify the source’s URLs and account for its TOTP and passkeys first. Choose once per source for all its new fields. The original keeps its fields in every case.

| Choice | Result |
| --- | --- |
| **Copy only if archived** (default) | Copy the fields to the kept login only when you approve archiving the source. |
| **Copy even if kept active** | Copy the fields to the kept login. You can leave the source active or separately approve archiving it. |
| **Leave on source only** | Skip the copy and keep the source active. |

The app skips duplicate notes and identical fields, preserves field types and appends new notes after a blank line. Conflicting fields or oversized notes keep the affected login active.

If two notes fit individually but exceed the limit together, archive one source and use **Copy even if kept active** for the other’s fields. Unchecking an archive clears approvals that depended on its notes or fields.

</details>

<details>
<summary><strong>Active and backup TOTP keys</strong></summary>

- **Use as active TOTP** · First check that both logins belong to the same account. Each source starts at **Leave unchanged**.
- **Save as hidden field** · Back up another eligible key once the kept login has an active key or you select one. Clearing a newly selected active key clears any backups that depend on it.
- **Use existing backup** · Reuse a key saved in an earlier join without adding another field. Approve archiving the source separately.

**Invalid TOTP** means the setup field contains only whitespace. The app keeps that login for review and leaves the field unchanged.

</details>

<details>
<summary><strong>Active and backup passkeys</strong></summary>

Each passkey has its own dropdown. The original stays on its source login in every case.

| Action | What happens on the kept login |
| --- | --- |
| **Leave unchanged** | The default. Nothing is copied. |
| **Use as active passkey** | Copies one complete credential for sign-in. [Bitwarden supports one passkey per login](https://bitwarden.com/help/storing-passkeys/). The app never replaces an existing passkey. The passkey’s site must match an existing HTTPS website on both logins. |
| **Save as hidden field** | Stores the exported record as JSON in a [hidden custom field](https://bitwarden.com/help/custom-fields/). Identical backups are skipped. The field cannot sign in. |

To switch active passkeys, first set the current choice to **Leave unchanged** or **Save as hidden field**. Verify that the passkey belongs to the same account and test sign-in after import before relying on the copy.

</details>

**Before archiving a source**, account for every key and verify its websites. Check **Archive** for each eligible source you want to archive. Unchecked sources stay active. Changing the action or going back clears archive approvals. A hidden backup never authorizes permanent removal.

> [!IMPORTANT]
> **Hidden backups can’t sign in or generate codes in Bitwarden.** Keep the original login and [unarchive it](https://bitwarden.com/help/managing-items/#archive) when needed. [Older exported passkeys](https://bitwarden.com/help/export-your-data/) may have stale counters, so a saved copy may stop working.
>
> Hidden fields use the vault’s existing encryption. They can be revealed or [autofilled into matching website fields](https://bitwarden.com/help/auto-fill-custom-fields/). Random field names reduce accidental matches. Only back up keys for the same account.

### Check and undo changes

| Open | What to check |
| --- | --- |
| **Progress** | Select an automatic join to see what it copied, archived, removed or left active. The tab counts joins applied this session. |
| **Archived** | Review originals, newest first, including items archived before you opened the vault. Trash and removed items are excluded. |
| **All items** | Inspect the working copy. A group can still appear in **Duplicates** when two or more matching logins remain active. |
| **Compare JSON** | Compare local edits with the original export. Sensitive values start masked. |

**Undo** reverses the latest join, even when you’re viewing an earlier one. **Reset changes** previews how many items it will unarchive or restore. Closing the vault clears session history and discards unexported work. Saved files contain the vault without the join history.

<details>
<summary><strong>Search and inspect a login</strong></summary>

**All items** and **Archived** show up to 200 items per page. Search checks names, usernames and URLs across every page and keeps the tab total unchanged. Click an item name or focus it and press **Enter**.

Use the eye icons for individual values. **Reveal all** shows every masked field in the dialog, including TOTP secrets, passkeys, key backups and SSH private keys. **Reveal JSON** shows the complete record, including extra metadata. Press **Esc** to hide the values.

</details>

### Save a new encrypted copy

1. Choose **Export vault** and check the item counts.
2. Enter a strong export password of at least 15 characters twice.
3. Select **Export encrypted JSON** and save a new file. Your original stays unchanged.

If the vault exceeds [Bitwarden’s import limits](https://bitwarden.com/help/import-data/#file-limits), **Export vault** shows the counts and limits for affected items, folders or folder assignments. You can still save the entire working copy, even if it’s too large for a single import.

<details>
<summary><strong>Preview the export dialog with one archived login</strong></summary>

<p align="center">
  <img src="docs/screenshots/export-vault.png" alt="Encrypted export includes all five items, one archived and zero removed, with both password fields empty" />
</p>

</details>

> [!WARNING]
> **Importing into a populated Bitwarden vault can create more duplicates.** [Bitwarden imports](https://bitwarden.com/help/import-data/) add new entries. Existing online logins stay unchanged, even if you archived their copies here. Test the workflow with sample data in a separate, empty vault first.
>
> Keep separate backups of attachments, trash, Sends and organization-owned items. An [individual encrypted JSON export](https://bitwarden.com/help/export-your-data/) excludes these.

## Privacy

- **Local processing.** Decryption, comparison and encryption run on your device. The app has no analytics or automatic update client. [Window security rules](electron/windowSecurity.ts) block network requests from the interface. Only the Flatpak package adds an OS-level network restriction.
- **External links.** If you confirm **Open in Bitwarden**, the app opens a `vault.bitwarden.com` link containing the selected item ID in your default browser. The browser has its own network access. Demo links are disabled.
- **Sensitive data.** Use the eye icons or select masked lines in **Compare JSON** to reveal multiple values side by side. **Reveal all** applies to the current item, duplicate group or JSON page. Use **Hide all** or **Esc** to mask values again. Closing the dialog, changing pages or switching away from the app also hides them.
- **After use.** Close the vault when finished. The unlocked vault is held in memory while you work. Complete memory erasure cannot be guaranteed, and clipboard managers may retain copied URLs.

Read about [encryption and security limits](docs/development.md#cryptography) or [how joins protect source entries](docs/development.md#manual-and-automatic-joining).

## Development

Vault Deduplicate uses Electron, React and TypeScript. To match CI, use Node.js 24.22.2. Run these commands from the repository root.

```bash
npm ci
npm test
npm run dev
```

| Command | Purpose |
| --- | --- |
| `npm run dev` | Build and open the desktop app. |
| `npm run build` | Check types and build the interface and desktop bridge in `dist/` without launching Electron. |
| `npm test` | Run the tests, including encrypted files generated with the Bitwarden SDK using PBKDF2 and Argon2id. |
| `npm run test:ui` | After building, check the demo join, encrypted save and reopen, Undo, manual review after a local join and a large synthetic vault in Electron. |

<details>
<summary><strong>Why does the desktop bridge use <code>.cts</code>?</strong></summary>

[Electron’s main process](electron/main.ts) runs TypeScript directly. Before [React](src/main.tsx) starts, Electron runs a small script called a preload in the sandboxed window. [Sandboxed preloads](https://www.electronjs.org/docs/latest/tutorial/esm#sandboxed-preload-scripts-cant-use-esm-imports) run as plain JavaScript and use `require("electron")` to load Electron’s APIs.

The [`.cts` extension](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-4-7.html#new-file-extensions) tells TypeScript to compile [desktopBridge.cts](electron/desktopBridge.cts) as CommonJS. The build produces `dist/desktopBridge.cjs`, the file Electron loads.

Renaming the source to `.ts` alone would produce `desktopBridge.js` with an `export {}` statement under our [current build settings](package.json). The sandboxed preload cannot run that syntax. Using `.cts` keeps the bridge type-checked without a separate bundler.

</details>

[Developer guide](docs/development.md#development-and-testing) · [Architecture](docs/development.md#architecture) · [Build installers](docs/development.md#build-installers) · [Release guide](docs/development.md#releases) · [README animation](showAnimations/README.md)

### GitHub Actions and releases

The [workflow](.github/workflows/release.yml) runs tests, checks types and builds the interface on Linux, Windows and macOS for pull requests, pushes to `main` and manual runs. **Pushing a matching version tag prepares a draft release.**

<details>
<summary><strong>Download test installers without publishing a release</strong></summary>

1. Open [Actions](https://github.com/vladimirzb/VaultDeduplicate/actions/workflows/release.yml), select **Run workflow** and choose a branch.
2. Check **Build test installers for all platforms without creating a release** and start the run.
3. Open the run summary and download the ZIP for your platform under **Artifacts**. Extract it before installing.

Each platform uploads its own packages after the app passes a startup check. A successful platform’s download stays available for seven days even if another platform fails. These builds use no signing credentials and never create a release.

</details>

<details>
<summary><strong>Prepare and publish a release</strong></summary>

1. **Commit your code changes in VS Code.**

   On `main`, open **Source Control**, stage the changes you want to release and select **Commit**. This saves your work locally. Check that the working tree is clean before running npm.

2. **Bump the version from the repository root.**

   Run **one** version command. For a bug fix, use `patch`.

   ```bash
   npm version patch
   ```

   For a backward-compatible feature, use `npm version minor`. For a breaking change, use `npm version major`.

   npm updates `package.json` and `package-lock.json`, commits both files and creates an annotated Git tag locally. **You don’t need to commit again or create the tag yourself.**

3. **Push the commits and tag to GitHub.**

   ```bash
   git push --follow-tags
   ```

   With `main` tracking `origin/main`, this pushes both commits and any missing annotated tags in the branch’s history. A regular push can leave the tag on your machine, so the checks pass without creating a draft.

> In VS Code, use **Git: Push (Follow Tags)** from the Command Palette. If you already pushed `main` with regular **Push**, [push the existing tag](docs/development.md#if-you-pushed-main-without-the-tag) without bumping the version again.

The [tag run](https://github.com/vladimirzb/VaultDeduplicate/actions/workflows/release.yml) checks the version, reruns the tests and builds [seven installers](.github/ci/). It creates a [draft release](https://github.com/vladimirzb/VaultDeduplicate/releases) with the installers, source, license notices and SHA-256 checksums. Versions such as `v1.0.0-rc.1` are marked as prereleases.

Before selecting **Publish release**, verify the [signing status](docs/development.md#release-signing) and [test a synthetic export in an empty Bitwarden vault](docs/development.md#test-an-export-in-bitwarden). New published releases are immutable. To correct a published installer, release a new version.

</details>

## Contributing

Use the demo or synthetic data for bug reports. Include the app version, platform and steps to reproduce. Run `npm test` and `npm run build` before opening a pull request.

[Report vulnerabilities privately](https://github.com/vladimirzb/VaultDeduplicate/security/advisories/new) or ask a maintainer for a private channel if reporting is unavailable. Never post vault files, passwords, sensitive logs or signing keys.

---

<p align="center">
  Vault Deduplicate is an independent project unaffiliated with Bitwarden.<br />
  <a href="LICENSE">GPL-3.0-only</a> · <a href="THIRD_PARTY_NOTICES.md">Third-party notices</a> · <a href="#vault-deduplicate">Back to top</a>
</p>
