<p align="center">
  <img src="public/vault-deduplicate.svg" alt="" width="96" height="96" />
</p>

<h1 align="center">Vault Deduplicate</h1>

<p align="center">
  <strong>Find and merge duplicate logins in a Bitwarden export.</strong><br />
  Compare entries on your device, review each change and save a new encrypted copy.
</p>

<p align="center">
  <a href="https://github.com/vladimirzb/VaultDeduplicate/releases"><strong>Download for Linux, Windows or macOS</strong></a><br />
  <a href="#installation">Install</a> &nbsp;·&nbsp;
  <a href="#review-your-vault">Guide</a> &nbsp;·&nbsp;
  <a href="#why-a-login-stays">Join safeguards</a> &nbsp;·&nbsp;
  <a href="#privacy">Privacy</a> &nbsp;·&nbsp;
  <a href="#development">Development</a>
</p>

## Try the demo

Choose **Try the demo vault**. Leave **Everyday duplicates** selected for the first walkthrough, or choose **Multiple passkeys** to try five passkeys across four logins. The password is already filled in.

For **Everyday duplicates**, select **Unlock vault** → **Duplicates** and expand **Demo main login** to compare the four logins, one per row.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/comparison-light.png" />
  <img src="docs/screenshots/demo-preview.png" alt="Four demo logins share a password. Demo protected login has one passkey and the second of two distinct TOTP keys. Passwords and notes are masked." />
</picture>

All four passwords match. Two logins use **different keys** to generate time-based one-time passwords (TOTP). The labels **Key 1** and **Key 2** let you tell the keys apart while keeping both hidden.

*Demo protected login* also has a simulated passkey. The **Passkeys** column shows the count and labels distinct sets when several logins have passkeys. **Reveal all** keeps the keys hidden.

<details>
<summary><strong>Multiple passkeys · Add five hidden fields and choose which logins to archive</strong></summary>

1. Choose **Try the demo vault** → **Multiple passkeys** → **Unlock vault**. In **Duplicates**, expand the group and select **Join**.
2. Keep *Main account*. Check *Work laptop*, *Personal phone* and *Travel tablet*. The tablet shows **2 custom fields** beside its passkey. The count keeps field names and values hidden.

![Join selection showing two custom fields and a passkey beside Travel tablet](docs/screenshots/passkey-selection.png)

3. Select **Review join** and verify all three websites. Choose **Save as hidden field** for the phone’s TOTP and each of the four passkeys. The laptop has two separate dropdowns. The phone and tablet have one each. **Use as active passkey** is disabled because *Main account* already has one.
4. Choose **Review changes**. Under **Key backups**, check that *Main account* will receive five hidden fields. Its existing passkey and active TOTP stay unchanged.
5. Under **Original logins**, check **Archive Work laptop** and **Archive Personal phone**. Two logins remain active. Check **Archive Travel tablet** to copy its note and two custom fields to *Main account*. The archived tablet keeps the originals.

![Confirmation showing five key backups, the tablet’s note and two custom fields to copy, and three logins to archive](docs/screenshots/passkey-review.png)

Confirm and **Apply join locally**. In **All items**, *Main account* now shows **7 custom fields** including the five key backups. The archived tablet still shows two. Choose **Undo** to restore the original logins and counts.

</details>

<details>
<summary><strong>Open the sample vault and compare only the differences</strong></summary>

| Choose the built-in demo | Unlock the sample file |
| :---: | :---: |
| [![Opening screen with Try the demo vault below the file picker](docs/screenshots/open-vault.png)](docs/screenshots/open-vault.png) | [![Unlock screen with Everyday duplicates selected, Multiple passkeys available and the password masked](docs/screenshots/unlock-demo.png)](docs/screenshots/unlock-demo.png) |

**All items** starts with four logins and a secure note. In **Duplicates**, turn on **Only differences** to hide matching columns. The **Additional data** column shows that *Demo protected login* has extra information. Its contents stay hidden, and the join keeps that login for review.

![Filtered comparison showing websites, TOTP keys, passkey counts, additional data and modification dates](docs/screenshots/duplicate-overview.png)

</details>

<details>
<summary><strong>Join two sources, archive one login and undo the change</strong></summary>

**1. Choose the login to keep**

Select **Join**, then **Keep** beside *Demo main login*. Check *Demo same-domain login* and *Demo protected login*. Leave *Demo similar-domain login* unchecked. The indented checkboxes let you choose individual websites.

Hover over the ⓘ beside **Extra fields won’t transfer** or focus it with **Tab**. The demo shows that the kept login lacks `item.syntheticMetadata`. The tooltip lists field names and hides their values.

![Join selection with one login to keep, two joining and one ignored](docs/screenshots/join-selection.png)

**2. Verify both websites and review the archive**

Select **Review join**. On **Verify access**, **Automatic** is selected by default. Check both sample URLs and their autofill rules. Key transfers are off by default.

| Verify the destinations | Confirm the local changes |
| --- | --- |
| Set *Demo same-domain login* to **Use as active TOTP** and leave *Demo protected login* unchanged. Choose **Review changes**. | Leave **Archive duplicates** selected. Verify the key’s source and check **Archive Demo same-domain login**. The warning explains why *Demo protected login* stays active. |
| [![Verify access showing two checked websites and Demo same-domain login selected as the active TOTP source](docs/screenshots/join-verification.png)](docs/screenshots/join-verification.png) | [![Confirmation shows two URLs to add, one login to archive, the protected login kept active and zero removals](docs/screenshots/automatic-join-summary.png)](docs/screenshots/automatic-join-summary.png) |

**3. Check the result**

Confirm the review, choose **Apply join locally** and open **All items**. All five items remain. The same-domain login has an **Archived** badge and keeps its copy of the key. The main login now has the copied key. The protected login keeps its own key.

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

## Installation

Choose a package from [GitHub Releases](https://github.com/vladimirzb/VaultDeduplicate/releases). Available downloads vary by release.

| Platform | Recommended download | Other options |
| --- | --- | --- |
| Linux x64 | **Flatpak** (`.flatpak`) | `.deb` for Debian or Ubuntu, `.rpm` for Fedora, or `.AppImage` |
| Windows x64 | **Windows installer** (`-setup.exe`) | `.msi` for managed installations |
| macOS (Apple silicon and Intel) | **Universal disk image** (`-macOS-universal.dmg`) | — |

**Linux** · We recommend Flatpak. Its [sandbox](https://docs.flatpak.org/en/latest/sandbox-permissions.html) blocks direct network access by default. You can open and save files without giving the app access to your entire home folder.

**macOS** · Open the disk image and drag **Vault Deduplicate** into **Applications**. [Gatekeeper](https://support.apple.com/en-us/102445) may block previews without Apple notarization.

**Windows and macOS** · Check the release notes for signing status. Windows may warn about unsigned installers. Use the demo vault when testing preview builds.

<details>
<summary>Install and launch the Flatpak</summary>

[Set up Flatpak and Flathub](https://flatpak.org/setup/), then run these commands from the folder containing the downloaded bundle.

```bash
flatpak install --user ./Vault-Deduplicate-x86_64.flatpak
flatpak run io.github.vladimirzb.vaultdeduplicate
```

Flatpak may download the required runtime during installation. You can then launch **Vault Deduplicate** from your applications menu.

</details>

<details>
<summary>Run the AppImage</summary>

To run the AppImage, open its properties in your file manager, allow it to run as a program and double-click it.

</details>

<details>
<summary>Verify a download</summary>

Compare the file’s SHA-256 hash with its entry in the release’s `SHA256SUMS.txt`. Replace `filename` with the name of the downloaded file.

| Platform | Command |
| --- | --- |
| Linux | `sha256sum "filename"` |
| Windows PowerShell | `Get-FileHash "filename" -Algorithm SHA256` |
| macOS | `shasum -a 256 "filename"` |

A matching hash checks file integrity. It cannot establish who published the file. Unsigned builds may trigger an operating system warning.

</details>

## Review your vault

### Open a password-protected export

In Bitwarden, choose [`.json (Encrypted)` → **Password protected**](https://bitwarden.com/help/encrypted-export/). Keep the original backup. Vault Deduplicate cannot open account-restricted exports.

Drag the file into the app or select **Choose file**. Enter the password you chose for the export and select **Unlock vault**. The app processes the whole file in memory, so very large vaults may take longer to open and require more RAM.

The app checks the vault structure and archive dates when you open a file and again before saving. If an item has an invalid archive date, the error gives its item number without displaying its contents.

### Compare and join logins

1. **Compare** · Open **Duplicates** to search and sort groups. Archived and deleted logins stay in the file and are excluded from joins. Usernames must match exactly, including case. Domains can match or look similar. Check the full addresses even when passwords match.
2. **Select** · Choose **Join**, then **Keep** beside one login. Check the sources and URLs to transfer. **Change** lets you choose a different main login and clears the selection. Passkeys stay with their original entries.
3. **Verify** · Choose **Review join** and select a method below. Check each flagged address and autofill rule. The app skips unverified URLs. For automatic joins, choose which TOTP keys and passkeys to copy.
4. **Confirm** · Select **Review changes**. The preview lists active credentials separately from **Key backups**. **Original logins** shows the archive or removal choices and which notes and custom fields will copy. Expand the website count to see full addresses and match rules. **Details** shows modification dates, ignored logins and any backup field names.

| Method | What happens |
| --- | --- |
| **Manual** | Copy each approved URL into Bitwarden and set its match rule. Review **Archive candidates** yourself. The checklist uses the main login in the original export. |
| **Automatic** | Review URLs, the active TOTP key, the active passkey and optional backups, then choose what happens to eligible sources. **Apply join locally** changes only your working copy. |

**After joining** offers three choices when a source passes the [join safeguards](#why-a-login-stays).

- **Archive duplicates** is the default. The complete source stays in **All items** and the encrypted export. Future duplicate scans skip it. [Bitwarden Archive](https://bitwarden.com/help/managing-items/#archive) requires a paid plan and keeps archived items out of normal search and autofill.
- **Keep duplicates active** copies approved data to the main login and leaves the sources available for future scans. Use this option if you don’t have Bitwarden Archive.
- **Remove duplicates from export** omits eligible sources from the new file. Keep the original backup.

If the vault already contains archived items, the preview shows how many this join will archive and how many will be archived overall. **Back** preserves **Keep duplicates active**. If you selected **Remove duplicates from export**, you’ll need to select it again. Review and confirm the changes again before applying.

**Switching from automatic to manual?** Suppose a source has two new URLs and you added just one to the main login locally. When you review the same pair manually and verify both URLs, the manual review still lists both. The online login hasn’t changed.

> [!IMPORTANT]
> Before archiving or deleting a source in Bitwarden, save and test the main login. Check the source for attachments and edits made since the export. If either login has changed online, start with a fresh export.

### Why a login stays

Both join previews show skipped URLs and explain why each protected login stays active. If several logins have the same name, use the item number to follow each one from comparison through confirmation.

| What the app finds | What happens |
| --- | --- |
| A URL needs verification | The app skips it until you check the destination and its match rule. |
| The same URL has conflicting match rules, or the logins have different [HTTP authentication settings](https://bitwarden.com/help/basic-auth-autofill/) | The app blocks the affected transfer and keeps the source. Verifying the website cannot override the conflict. |
| The source is newer, or either modification date is missing or invalid | The app keeps the source so you can check which login is current. |
| The main login or source has a missing or repeated ID | **Open in Bitwarden** is unavailable for the affected login. Manual review keeps the source out of **Archive candidates**. |
| A source has local edits | Manual review skips transfers from that source. Use **Undo** to reverse the edits or open a fresh Bitwarden export. |
| A source has passkeys | It stays active unless you copy every passkey as active or as a backup and separately approve archiving. The app never removes a login with passkeys. |
| Notes or custom fields differ | In an automatic join, check **Archive** beside an eligible source to copy its notes and custom fields to the kept login. Leave it unchecked to keep the source active and skip that copy. |
| The source has other data the join can’t preserve | The source stays active, even if you back up all its keys. |

**Notes and custom fields.** New notes follow the main login’s existing notes after a blank line. The app skips duplicate notes and identical fields, preserves field types and leaves the archived originals intact. If two fields share a name but differ, or the combined notes are too long, the source stays active and none of its notes or custom fields are copied. Website and key choices are separate.

**Two-factor codes (TOTP).** Each source defaults to **Leave unchanged**. Choose **Use as active TOTP** only after checking that both logins belong to the same account. The app never overwrites an existing key. Removing a TOTP source requires an exact match with the final active key, approval for that specific login and all other safety checks.

**Extra TOTP keys.** Once the kept login has an active key or you select one, choose **Save as hidden field** for any other eligible key. The app skips keys already saved in hidden fields. Clearing a newly chosen active key clears the TOTP backups that depend on it.

**Passkeys.** Each passkey has its own dropdown. The original stays on its source login in every case.

| Action | What happens on the kept login |
| --- | --- |
| **Leave unchanged** | The default. Nothing is copied. |
| **Use as active passkey** | Copies one complete credential for sign-in. [Bitwarden supports one passkey per login](https://bitwarden.com/help/storing-passkeys/). The app never replaces an existing passkey. The passkey’s site must match an existing HTTPS website on both logins. |
| **Save as hidden field** | Stores the exported record as JSON in a [hidden custom field](https://bitwarden.com/help/custom-fields/). Identical backups are skipped. The field cannot sign in. |

To switch active passkeys, first set the current choice to **Leave unchanged** or **Save as hidden field**. Verify that the passkey belongs to the same account and test sign-in after import before relying on the copy.

**Archiving a backup source.** After you account for every key and verify the websites, check **Archive** beside each eligible login. Unchecked sources stay active. Changing the action or going back clears the archive approvals. A hidden backup never authorizes permanent removal.

> Hidden fields use the vault’s existing encryption. They can be revealed or [autofilled into matching website fields](https://bitwarden.com/help/auto-fill-custom-fields/). Random field names reduce accidental matches. Only back up keys for the same account.
>
> Hidden copies can’t sign in or generate codes in Bitwarden. Keep the original login and [unarchive it](https://bitwarden.com/help/managing-items/#archive) when needed. [Older exported passkeys](https://bitwarden.com/help/export-your-data/) may have stale counters, so a saved copy may stop working.

**Invalid TOTP** means the setup field contains only whitespace. The app keeps that login for review and leaves the field unchanged.

### Save a new encrypted copy

Use **Compare JSON** to check local changes or **Undo** to reverse the last join. **Reset changes** shows how many items it will unarchive or restore from the original file. Closing the vault discards unexported work and leaves saved files unchanged.

When you’re ready, choose **Export vault**. Check the item counts, enter a strong password of at least 15 characters twice and select **Export encrypted JSON**. Your original file stays unchanged.

If the vault exceeds [Bitwarden’s import limits](https://bitwarden.com/help/import-data/#file-limits), **Export vault** shows the affected counts and limits for items, folders or folder assignments. You can still save the complete encrypted backup. The app keeps every record in your working copy, even when the file is too large for a single import.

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
- **Sensitive data.** Use the eye icons or select masked lines in **Compare JSON** to reveal multiple values side by side. **Reveal all** shows masked values in the current group or JSON page. Use **Hide all** or **Esc** to mask them again. Changing pages or switching away from the app also hides them.
- **After use.** Close the vault when finished. The unlocked vault is held in memory while you work. Complete memory erasure cannot be guaranteed, and clipboard managers may retain copied URLs.

Read about [encryption and security limits](docs/development.md#cryptography) or [how joins protect source entries](docs/development.md#manual-and-automatic-joining).

## Development

The desktop app uses Electron, React and TypeScript. Use Node.js 24.22.2 to match CI and run these commands from the repository root.

```bash
npm ci
npm test
npm run dev
```

`npm run dev` builds the app and opens Electron. `npm run build` checks types and builds the interface and desktop bridge in `dist/` without launching the app.

`npm test` includes encrypted files generated with the Bitwarden SDK using PBKDF2 and Argon2id. After building, run `npm run test:ui` to check the demo join, encrypted save and reopen, Undo, manual review after a local join and a large synthetic vault in Electron.

<details>
<summary>Why does the desktop bridge use <code>.cts</code>?</summary>

[Electron’s main process](electron/main.ts) runs TypeScript directly. Before [React](src/main.tsx) starts, Electron runs a small script called a preload in the sandboxed window. [Sandboxed preloads](https://www.electronjs.org/docs/latest/tutorial/esm#sandboxed-preload-scripts-cant-use-esm-imports) run as plain JavaScript and use `require("electron")` to load Electron’s APIs.

The [`.cts` extension](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-4-7.html#new-file-extensions) tells TypeScript to compile [desktopBridge.cts](electron/desktopBridge.cts) as CommonJS. The build produces `dist/desktopBridge.cjs`, the file Electron loads.

Renaming the source to `.ts` alone would produce `desktopBridge.js` with an `export {}` statement under our [current build settings](package.json). The sandboxed preload cannot run that syntax. Using `.cts` keeps the bridge type-checked without a separate bundler.

</details>

[Development and testing](docs/development.md#development-and-testing) · [Architecture](docs/development.md#architecture) · [Build installers](docs/development.md#build-installers) · [Release guide](docs/development.md#releases)

### GitHub Actions and releases

The [workflow](.github/workflows/release.yml) runs tests, checks types and builds the interface on Linux, Windows and macOS for pull requests, pushes to `main` and manual runs. **Pushing a matching version tag prepares a draft release.**

<details>
<summary>Download test installers without publishing a release</summary>

1. Open [Actions](https://github.com/vladimirzb/VaultDeduplicate/actions/workflows/release.yml), select **Run workflow** and choose a branch.
2. Check **Build test installers for all platforms without creating a release** and start the run.
3. Open the run summary and download the ZIP for your platform under **Artifacts**. Extract it before installing.

Each platform uploads its own packages after the app passes a startup check. A successful platform’s download stays available for seven days even if another platform fails. These builds use no signing credentials and never create a release.

</details>

<details>
<summary>Prepare and publish a release</summary>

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
