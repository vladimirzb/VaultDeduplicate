<p align="center">
  <img src="public/vault-deduplicate.svg" alt="" width="84" height="84" />
</p>

<h1 align="center">Vault Deduplicate</h1>

<p align="center">
  Find duplicate logins in a Bitwarden export.<br />
  Compare them on your device, review each change and save a new encrypted copy.
</p>

<p align="center">
  <a href="https://github.com/vladimirzb/VaultDeduplicate/releases"><strong>Download for Linux, Windows or macOS</strong></a> ·
  <a href="#try-the-demo">Try the demo</a> ·
  <a href="#review-your-vault">User guide</a> ·
  <a href="#privacy">Privacy</a> ·
  <a href="docs/development.md">Developer guide</a>
</p>

## Installation

Choose a package from [GitHub Releases](https://github.com/vladimirzb/VaultDeduplicate/releases). Available downloads vary by release.

| Platform | Recommended download | Other options |
| --- | --- | --- |
| Linux x64 | **Flatpak** (`.flatpak`) | `.deb` for Debian or Ubuntu, `.rpm` for Fedora, or `.AppImage` |
| Windows x64 | **Windows installer** (`-setup.exe`) | `.msi` for managed installations |
| macOS (Apple silicon and Intel) | **Universal disk image** (`-macOS-universal.dmg`) | Test build |

**We recommend Flatpak on Linux.** Its [sandbox](https://docs.flatpak.org/en/latest/sandbox-permissions.html) blocks direct network access by default. You can open and save files without giving the app access to your entire home folder.

**macOS preview.** Open the disk image and drag **Vault Deduplicate** into **Applications**. The app uses an ad hoc signature and has no Apple notarization. [Gatekeeper](https://support.apple.com/en-us/102445) may block it. Use the demo vault for testing.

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

## Try the demo

Choose **Try the demo vault**, then **Unlock vault**. The app fills in the correct password for the encrypted sample automatically. Your own exports still require the password you chose in Bitwarden.

The sample contains four logins and a secure note. Open **Duplicates**, expand **Demo main login** and turn on **Only differences** to see which websites, two-factor settings and dates differ.

[![Four sample logins with matching passwords and two distinct TOTP keys](docs/screenshots/demo-preview.png)](docs/screenshots/duplicate-overview.png)

<details>
<summary>Try joining two logins with different TOTP keys, then undo it</summary>

The TOTP row shows **Configured · 1** and **Configured · 2**. These numbers distinguish the two setup keys without revealing either one.

1. Select **Join**. Choose **Keep** for *Demo main login* and **Join** for *Demo same-domain login* and *Demo protected login*. Leave *Demo similar-domain login* on **Ignore**. [See the selection](docs/screenshots/join-selection.png).
2. Choose **Review join** → **Automatic join**. Verify both sample websites and match rules. Notice that **Keep all TOTP settings unchanged** is still selected.
3. Select [**Copy TOTP from Demo same-domain login**](docs/screenshots/join-verification.png), then **Review changes**. Both source logins stay by default.
4. To test removal, check **Remove Demo same-domain login from the local copy**. The [final preview](docs/screenshots/automatic-join-summary.png) shows one removal. Confirm and select **Apply join locally**. The [four remaining items](docs/screenshots/modified-vault.png) include *Demo main login* with the copied key and *Demo protected login* with its original key.
5. Open **Compare JSON** to [inspect the changes](docs/screenshots/json-comparison.png). Close the comparison and choose **Undo** to restore all five items.

Try keeping *Demo protected login* and joining *Demo same-domain login* directly. The two keys differ, so the app keeps both logins and blocks the overwrite.

</details>

## Review your vault

1. **Export from Bitwarden.** Choose [`.json (Encrypted)` → **Password protected**](https://bitwarden.com/help/encrypted-export/). Keep the original backup. Account-restricted exports are unsupported.
2. **Unlock the file.** Drag the JSON file into the app or click **Choose file**. Enter the export password and select **Unlock vault**. The file size limit is 32 MiB.
3. **Compare logins.** Open **Duplicates** to search and sort groups. Logins appear together when their usernames match exactly, including case, and their domains match or look similar. Check the full addresses. A similar domain or a shared password can be misleading.
4. **Choose what to keep.** Select **Join**, mark one login **Keep** and choose the sources and URLs to transfer. Passkeys stay with their original entries.
5. **Verify the websites.** Choose **Review join** and select a join method. Review each flagged destination and its autofill rule. Unverified URLs are skipped. Choose **Review changes** to check the final list.

| Your goal | Choose | What happens |
| --- | --- | --- |
| Update individual entries in Bitwarden | **Manual join** | Copy the reviewed URLs and edit the entries yourself. Test each login before deleting anything. |
| Create a cleaned export | **Automatic join** | Review URLs, optional TOTP transfers and the entries to remove or preserve. **Apply join locally** changes only your working copy. |

**Two-factor authentication (TOTP).** In an automatic join, select **Copy TOTP** only after checking that both logins belong to the same account. This copies the setup key used to generate codes. An existing key is never overwritten.

The source login stays by default. If the kept login will have the exact same key and every other check passes, you can separately approve removal on the confirmation screen. Leave that box unchecked to keep a backup.

For a local join, use **Compare JSON** to check the result, **Undo** to reverse the last join or **Reset changes** to start over. Choose **Export vault** to save a new encrypted JSON file with a password of at least 15 characters. The original file stays unchanged.

> [!WARNING]
> **Importing into a populated Bitwarden vault can create more duplicates.** [Bitwarden imports](https://bitwarden.com/help/import-data/) add entries without checking for duplicates. Test the workflow with sample data in a separate, empty vault first.
>
> Keep separate backups of attachments, trash, Sends and organization-owned items. An [individual encrypted JSON export](https://bitwarden.com/help/export-your-data/) excludes these.

## Privacy

- **Local processing.** Decryption, comparison and encryption run on your device. There is no analytics or automatic update client. Other installers lack Flatpak’s OS-level network restriction.
- **External links.** If you confirm **Open in Bitwarden**, the app opens a `vault.bitwarden.com` link containing the selected item ID in your default browser. The browser has its own network access. Demo links are disabled.
- **Sensitive data.** Use the eye icon in a comparison or select a masked line in **Compare JSON** to reveal one value for 15 seconds. Press **Esc** to hide it sooner. Item names remain visible.
- **After use.** Close the vault when finished. The unlocked vault is held in memory while you work. Complete memory erasure cannot be guaranteed, and clipboard managers may retain copied URLs.

Read about [encryption and security limits](docs/development.md#cryptography) or [how joins protect source entries](docs/development.md#manual-and-automatic-joining).

## Development

The desktop app uses Electron, React and TypeScript. Use Node.js 24.22.2 to match CI and run these commands from the repository root.

```bash
npm ci
npm test
npm run dev
```

Electron starts directly from [electron/main.ts](electron/main.ts). It opens the window where [src/main.tsx](src/main.tsx) starts React. `npm run build` checks the types and builds the interface and [desktop bridge](electron/desktopBridge.cts) in `dist/`.

[Development and testing](docs/development.md#development-and-testing) · [Architecture](docs/development.md#architecture) · [Build installers](docs/development.md#build-installers) · [Release guide](docs/development.md#releases)

### GitHub Actions and releases

The [GitHub Actions workflow](.github/workflows/release.yml) runs tests, checks types and builds the interface on Linux, Windows and macOS for pull requests, pushes to `main` and manual runs. **Pushing a matching version tag starts a separate build that prepares a draft release.** See [.github/ci](.github/ci/) for the installer settings and dependency script.

1. **Commit your code changes in VS Code.**

   On `main`, open **Source Control**, stage the changes you want to release and select **Commit**. This saves your work locally. Check that the working tree is clean before running npm.

2. **Bump the version from the repository root.**

   Run **one** version command. For a bug fix, use `patch`.

   ```bash
   npm version patch
   ```

   Starting from `0.2.7`, this creates `0.2.8` and tags it `v0.2.8`. For a backward-compatible feature, use `npm version minor` instead (`0.3.0`). For a breaking change, use `npm version major` (`1.0.0`).

   npm updates `package.json` and `package-lock.json`, commits both files and creates an annotated Git tag locally. **You don’t need to commit again or create the tag yourself.**

3. **Push the commits and tag to GitHub.**

   ```bash
   git push --follow-tags
   ```

   With `main` tracking `origin/main`, this pushes both commits and any missing annotated tags in the branch’s history. A regular push can leave the tag on your machine, so the checks pass without creating a draft.

> In VS Code, use **Git: Push (Follow Tags)** from the Command Palette. If you already pushed `main` with regular **Push**, [push the existing tag](docs/development.md#if-you-pushed-main-without-the-tag) without bumping the version again.

The [tag run](https://github.com/vladimirzb/VaultDeduplicate/actions/workflows/release.yml) checks the version, reruns the tests and builds seven installers. It creates a [draft release](https://github.com/vladimirzb/VaultDeduplicate/releases) with the installers, source, license notices and SHA-256 checksums. Review the draft and select **Publish release** when ready.

## Contributing

Use the demo or synthetic data for bug reports. Include the app version, platform and steps to reproduce. Run `npm test` and `npm run build` before opening a pull request.

[Report vulnerabilities privately](https://github.com/vladimirzb/VaultDeduplicate/security/advisories/new) or ask a maintainer for a private channel if reporting is unavailable. Never post vault files, passwords, sensitive logs or signing keys.

---

Vault Deduplicate is an independent project unaffiliated with Bitwarden. [GPL-3.0-only](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
