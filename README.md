<p align="center">
  <img src="VaultDeduplicate/public/vault-deduplicate.svg" alt="" width="84" height="84" />
</p>

<h1 align="center">Vault Deduplicate</h1>

<p align="center">
  Find duplicate logins in a Bitwarden export.<br />
  Compare them on your device, review each change and save a new encrypted copy.
</p>

<p align="center">
  <a href="https://github.com/vladimirzb/VaultDeduplicate/releases"><strong>Download for Linux or Windows</strong></a> ·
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

**We recommend Flatpak on Linux.** Its [sandbox](https://docs.flatpak.org/en/latest/sandbox-permissions.html) blocks direct network access by default. You can open and save files without giving the app access to your entire home folder.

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

A matching hash checks file integrity. It cannot establish who published the file. Unsigned builds may trigger an operating system warning.

</details>

## Try the demo

Choose **Try the demo vault** on the opening screen. The sample contains four logins and a secure note. Open **Duplicates**, expand **Demo main login** and turn on **Only differences** to see which websites, two-factor settings and dates differ.

[![Four sample logins with matching passwords, different websites and a two-factor code on one login](docs/screenshots/demo-preview.png)](docs/screenshots/duplicate-overview.png)

<details>
<summary>Walk through a join and undo it</summary>

The demo shows **one group of four related logins**. One login is protected because it has a two-factor code. The preview updates as you verify websites.

1. Select **Join**. Choose **Keep** for *Demo main login* and **Join** for *Demo same-domain login* and *Demo protected login*. Leave *Demo similar-domain login* on **Ignore**. [See the selection](docs/screenshots/join-selection.png).
2. Choose **Review join** → **Automatic join**. [Verify the protected login’s website and match rule](docs/screenshots/join-verification.png). The summary now shows two URLs to add and one item to remove.
3. Choose **Review changes**. Check the [final preview](docs/screenshots/automatic-join-summary.png), confirm it and choose **Apply join locally**. Open **All items** to see [four remaining items](docs/screenshots/modified-vault.png), including the protected login.
4. Open **Compare JSON** to [inspect the changes](docs/screenshots/json-comparison.png). Close the comparison and choose **Undo** to restore all five items.

</details>

## Review your vault

1. **Export from Bitwarden.** Choose [`.json (Encrypted)` → **Password protected**](https://bitwarden.com/help/encrypted-export/). Keep the original backup. Account-restricted exports are unsupported.
2. **Unlock the file.** Drag the JSON file into the app or click **Choose file**. Enter the export password and select **Unlock vault**. The file size limit is 32 MiB.
3. **Compare logins.** Open **Duplicates** to search and sort groups. Logins appear together when their usernames match exactly, including case, and their domains match or look similar. Check the full addresses. A similar domain or a shared password can be misleading.
4. **Choose what to keep.** Select **Join**, mark one login **Keep** and choose the sources and URLs to transfer. Two-factor codes and passkeys stay with their original entries.
5. **Verify the websites.** Choose **Review join** and select a join method. Review each flagged destination and its autofill rule. Unverified URLs are skipped. Choose **Review changes** to check the final list.

| Your goal | Choose | What happens |
| --- | --- | --- |
| Update individual entries in Bitwarden | **Manual join** | Copy the reviewed URLs and edit the entries yourself. Test each login before deleting anything. |
| Create a cleaned export | **Automatic join** | Preview the URLs to add and the entries to remove or preserve. **Apply join locally** changes only your working copy. |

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

The desktop app uses Electron, React and TypeScript. From the repository root, use Node.js 24.22.2 to match CI.

```bash
cd VaultDeduplicate
npm ci
npm test
npm run dev
```

[Development and testing](docs/development.md#development-and-testing) · [Architecture](docs/development.md#architecture) · [Build installers](docs/development.md#build-installers) · [Release guide](docs/development.md#releases)

### GitHub Actions and releases

The [workflow](.github/workflows/release.yml) tests and compiles the app on Linux and Windows for pull requests, pushes to `main` and manual runs. **Only pushing a matching Git tag starts the release build.** [npm tags](https://docs.npmjs.com/cli/v11/commands/npm-dist-tag/) like `latest` and `beta` label packages in the npm registry.

From the `VaultDeduplicate/` app folder, choose **one** command. These examples start at `0.2.4`.

| Change | Command | New version | Git tag to create |
| --- | --- | --- | --- |
| Bug fix | `npm version patch --no-git-tag-version` | `0.2.5` | `v0.2.5` |
| New feature | `npm version minor --no-git-tag-version` | `0.3.0` | `v0.3.0` |
| Breaking change | `npm version major --no-git-tag-version` | `1.0.0` | `v1.0.0` |

`--no-git-tag-version` leaves the commit and tag to you. [Commit and push](docs/development.md#prepare-a-release) both `package.json` and `package-lock.json` to `main`. Once checks pass, tag the tested commit and push the tag as in this patch example.

```bash
git tag v0.2.5 main
git push origin v0.2.5
```

> In VS Code, regular **Push** sends the branch. Use **Source Control → … → Tags → Push Tags** to send all local tags missing from GitHub, or use `git push origin v0.2.5` to send just one.

The [tag run](https://github.com/vladimirzb/VaultDeduplicate/actions/workflows/release.yml) checks the version, reruns the tests and builds six installers. It creates a [draft release](https://github.com/vladimirzb/VaultDeduplicate/releases) with the installers, source, license notices and SHA-256 checksums. Review the draft and select **Publish release** when ready.

## Contributing

Use the demo or synthetic data for bug reports. Include the app version, platform and steps to reproduce. Run `npm test` and `npm run build` before opening a pull request.

[Report vulnerabilities privately](https://github.com/vladimirzb/VaultDeduplicate/security/advisories/new) or ask a maintainer for a private channel if reporting is unavailable. Never post vault files, passwords, sensitive logs or signing keys.

---

Vault Deduplicate is an independent project unaffiliated with Bitwarden. [GPL-3.0-only](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
