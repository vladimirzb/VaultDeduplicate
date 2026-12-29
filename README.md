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
2. Open **Duplicates**. The default **Balanced** mode groups three logins.
3. Set **Detection** to **Broad** and expand **Demo main login** to compare all four. Open **Why grouped?** to see the matching sites and shared text.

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
| [![Opening screen with Try the demo vault below the file picker](docs/screenshots/open-vault.png)](docs/screenshots/open-vault.png) | [![Unlock screen showing all three demo vaults and the masked password](docs/screenshots/unlock-demo.png)](docs/screenshots/unlock-demo.png) |

**All items** contains four logins and a secure note. In **Duplicates**, choose **Broad** and turn on **Only differences** to hide matching columns. **Additional data** shows why *Demo protected login* needs review without revealing the extra information.

![Filtered comparison showing websites, TOTP keys, passkey counts, additional data and modification dates](docs/screenshots/duplicate-overview.png)

Choose **Edit group** and uncheck *Demo similar-domain login* to compare only the other three. Save the group, then choose **Restore detected groups** to bring back the original four.

![Edit group with three logins checked and Demo similar-domain login unchecked](docs/screenshots/edit-group.png)

</details>

<details>
<summary><strong>Join duplicates, archive one login and undo</strong></summary>

**1. Choose logins to join**

In **Broad** mode, select **Join**. Choose **Keep** for *Demo main login* and **Join** for *Demo same-domain login* and *Demo protected login*. Leave *Demo similar-domain login* on **Ignore**. The websites help you identify each login.

Hover over the ⓘ beside **Extra fields won’t transfer** or focus it with **Tab**. The demo shows that the kept login lacks `item.syntheticMetadata`. The tooltip lists field names and hides their values.

![Join selection with one login to keep, two joining and one ignored](docs/screenshots/join-selection.png)

**2. Verify the websites and review the archive**

Select **Review join**. On **Verify access**, leave **Automatic** selected. Select each source in turn. Under **Compare logins**, check its website and autofill rule, then select the checkbox beside the address. Key transfers are off by default.

| Verify the destinations | Confirm the local changes |
| --- | --- |
| Set *Demo same-domain login* to **Use as active TOTP** and leave *Demo protected login* unchanged. Choose **Review changes**. | Leave **Archive duplicates** selected. Follow the active TOTP arrow to *Demo main login*. Choose **Archive** on *Demo same-domain login*. The warning on *Demo protected login* explains why it stays active. |
| [![Compare logins showing matching credentials, a checked URL and Demo same-domain login selected as the active TOTP source](docs/screenshots/join-verification.png)](docs/screenshots/join-verification.png) | [![Confirmation shows two URLs to add, one login to archive, the protected login kept active and zero removals](docs/screenshots/automatic-join-summary.png)](docs/screenshots/automatic-join-summary.png) |

**3. Check that all five items are still there**

Choose **Join and archive 1 login** and open **All items**. The same-domain login now has an **Archived** badge. It keeps its original key, the main login has a copy and the protected login keeps its own key.

| Before · 5 active | After · 4 active and 1 archived |
| :---: | :---: |
| [![All items with three active logins checked and Join selected available](docs/screenshots/all-items.png)](docs/screenshots/all-items.png) | [![All five items with the same-domain login marked Archived and the protected login still active](docs/screenshots/modified-vault.png)](docs/screenshots/modified-vault.png) |

**4. Inspect the changes and undo**

Open **Compare JSON**. The main login and the archived login appear under **Modified items**. The comparison hides sensitive values by default.

![Original and modified JSON side by side with item names visible and sensitive values masked](docs/screenshots/json-comparison.png)

Close the comparison and choose **Undo** to reverse the join. The same-domain login becomes active again and all four logins reappear in the duplicate group.

</details>

<details>
<summary><strong>Choose an active passkey or save a hidden backup</strong></summary>

1. In **Everyday duplicates**, keep *Demo main login*. Join *Demo same-domain login* and *Demo protected login*. Choose **Review join** and verify both URLs.
2. Select *Demo same-domain login* and choose **Use as active TOTP**. Switch to *Demo protected login* and choose **Copy backup to Demo main login (Hidden custom field)** for its TOTP.
3. On *Demo protected login*, choose **Copy for sign-in**, then **Review changes**. The preview shows one active passkey and one hidden TOTP field. The extra metadata on *Demo protected login* keeps it active.

![Passkey menu showing the option to copy a backup to Demo main login as a hidden custom field](docs/screenshots/passkey-actions.png)

Choose **Back** and change the passkey to **Copy backup to Demo main login**. Review again. The kept login now gets two hidden custom fields and no active passkey. **Details** shows the field names.

![Verify access with a TOTP backup and a passkey backup selected for Demo protected login, with all key values hidden](docs/screenshots/key-backups.png)

To try archiving a backup source, start a fresh join. Keep *Demo protected login*, join *Demo same-domain login* and verify its website. Select **Copy backup to Demo protected login** → **Review changes**. Choose **Archive** on *Demo same-domain login*, then **Join and archive 1 login**. The archived login keeps its original TOTP key. The protected login keeps its active key and gets a hidden copy of the other key.

</details>

<details>
<summary><strong>Preview a manual join without changing the vault</strong></summary>

Choose **Keep** for *Demo main login* and **Join** for both logins marked **TOTP**. Choose **Review join** → **Manual**. Verify both sample websites and choose **Review changes**. The app lists each URL and match rule. Both sources must stay active because they hold two-factor keys.

![Manual review with two URLs ready to copy, no archive candidates and two logins to keep for review](docs/screenshots/manual-join.png)

Choose **Done** to close the review. Your working copy stays unchanged.

</details>

<details>
<summary><strong>Multiple passkeys · Back up four passkeys and a TOTP key</strong></summary>

This second sample has **five passkeys across four logins**. The goal is to keep one active passkey, back up the other four and archive the three original logins.

**1. Select the sources**

Choose **Try the demo vault** → **Multiple passkeys** → **Unlock vault**. In **Duplicates**, expand the group and select **Join**. Choose **Keep** for *Main account* and **Join** for *Work laptop*, *Personal phone* and *Travel tablet*. The tablet shows **2 custom fields** beside its passkey without revealing names or values.

![Join selection showing two custom fields and a passkey beside Travel tablet](docs/screenshots/passkey-selection.png)

**2. Choose what to copy**

Select **Review join**. Select each source in turn. Under **Compare logins**, check the address and match rule, then click either one to verify it.

- **Work laptop** · Choose **Copy backup to Main account (Hidden custom field)** for **Passkey 2**. *Main account* keeps **Passkey 1** for sign-in. *Work laptop* keeps both originals and stays active. Back up **Passkey 3** to make archiving available in the next step.

  ![Main account keeps Passkey 1 and gets a hidden backup of Passkey 2 from Work laptop. Passkey 3 is set to Don’t copy.](docs/screenshots/passkey-comparison.png)

- **Personal phone** · The yellow **TOTP skipped** warning means the phone’s key will stay on the phone login. Choose **Copy backup to Main account** for both its TOTP and its passkey.

  ![Personal phone with a passkey backup selected and a warning that its TOTP will not be copied](docs/screenshots/totp-skipped.png)

- **Travel tablet** · Choose **Copy backup to Main account** for its passkey. Under **Custom fields**, leave both fields checked. The green **Recommended** label marks this default.

![Both masked custom fields are checked in the Travel tablet column. Dashes under Main account show it has neither field.](docs/screenshots/custom-field-options.png)

**3. Preview the archive**

Choose **Review changes**. Open **Checks** to see that *Main account* will receive five hidden key backups and two custom fields from *Travel tablet*. Its existing passkey and active TOTP stay unchanged.

Choose **Archive** on *Work laptop* and *Personal phone* in the diagram. Leave *Travel tablet* set to **Keep active**. Its arrow shows that *Main account* will receive the tablet’s website, a passkey backup and two custom fields.

![Join preview showing both Work laptop passkeys being backed up, Work laptop and Personal phone marked for archiving, and Travel tablet staying active](docs/screenshots/join-diagram.png)

Choose **Archive** on *Travel tablet*. Its arrow to *Main account* now also includes notes. The archived tablet keeps the originals.

![Confirmation with passkey and TOTP backups, the tablet’s note and custom fields, and all three originals listed under Archive](docs/screenshots/passkey-review.png)

**4. Check the result**

Choose **Join and archive 3 logins**. Open **Progress** to see the completed join, even though the group has disappeared from **Duplicates**.

![Progress showing four active logins reduced to one, all three sources archived and the keys, notes and custom fields copied to Main account](docs/screenshots/progress.png)

Open **Archived** to check the three original logins. *Travel tablet* still has its passkey and two custom fields.

![Archived tab listing Work laptop, Personal phone and Travel tablet with their key indicators, custom field count and archive dates](docs/screenshots/archived.png)

Select *Travel tablet* to inspect the archived original. Close the dialog and open *Main account* in **All items**. Its **7 custom fields** include two copied fields and five key backups. Each backup has its own eye icon.

| Archived · Travel tablet | All items · Main account |
| :---: | :---: |
| ![Archived Travel tablet with its archive date, passkey, masked notes and two custom fields](docs/screenshots/archived-details.png) | ![Main account showing four websites, two copied fields, a TOTP backup and four passkey backups with sensitive values masked](docs/screenshots/joined-details.png) |

Close the dialog and choose **Undo** to restore the original logins and counts.

</details>

<details>
<summary><strong>Try all three detectors with 120 synthetic items</strong></summary>

Choose **Try the demo vault** → **Edge cases · 120 items** → **Unlock vault**. This [encrypted sample](src/lib/vault/demo-edge-cases.json) contains 110 active logins, four other active items, three archived logins and three in the trash. It includes deliberately incomplete credentials and unsupported records to test warnings. Use it only in the demo.

| Search in Duplicates | What to try |
| --- | --- |
| **Umbra** | Switch between Strict, Balanced and Broad. The group goes from absent to two logins to three. |
| **Kite** | Compare two separate pairs in Balanced with a single group of four in Broad. |
| **Lake** | In Broad, open **Why grouped?** to see which login connects two different sites. |
| **Beacon** | Compare shared passkeys, conflicting TOTP keys and hidden fields. Leave the keys unchanged and verify that both sources stay active. |
| **Indigo** | Check matching, conflicting, unnamed and linked custom fields. |
| **Atlas** | Keep *Atlas main* and join *Atlas spare*. Check that the archive count rises from three to four, then use **Undo**. |

![Why grouped shows the two direct matches connecting the three Lake logins in Broad mode](docs/screenshots/detection-links.png)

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

The app processes the entire file in memory, so large vaults may need more time and RAM. It checks the vault structure and archive dates on open and before saving. An invalid date error identifies the item by number without exposing its contents. The app rejects duplicate property names inside a single JSON object because reading it could silently discard data. Separate custom fields can still share a name.

### Compare and join logins

- **Choose logins yourself.** In **All items**, check two or more active logins and choose **Join selected**. You can search again or change pages without losing your selection. The count includes hidden rows. Only the checked logins appear in the review, even if the scanner found no matches.
- **Use suggested matches.** In **Duplicates**, choose a detection mode, expand a group and choose **Join**. All three modes require an exact, case-sensitive username. The [scanner](docs/development.md#duplicate-detection) compares passwords after forming groups.
- **Correct a group.** Choose **Edit group** beside **Join**. Search for a missed login and check it, or uncheck a false match. **Save group** updates the comparison and join review. If fewer than two logins remain, **Hide group** dismisses the suggestion. All vault entries stay intact.

| Detection | What connects two logins | Groups in the 120-item demo |
| --- | --- | ---: |
| **Strict** | Same hostname, including subdomains. Paths and ports may differ. | 31 |
| **Balanced** (default) | Same base domain, such as `app.example.com` and `shop.example.com`. | 34 |
| **Broad** | Same base domain or similar names, such as `example.com` and `example.net`. | 35 |

Every vault opens in **Balanced** mode. Switching modes rebuilds the groups and asks before discarding group edits. **Restore detected groups** resets all group edits immediately. Applying a join, using **Undo** or resetting the vault starts a new scan in the current mode.

**Why grouped?** shows the direct matches that connect a detected group. One login can link two different sites, so check each site before joining. Search and sort apply to all groups, with up to 200 groups per page.

1. **Select** · Logins checked in **All items** or **Edit group** start on **Join**. Untouched suggestions start on **Ignore**. Choose **Keep** for one login and set at least one other to **Join**. If you change which login to keep, the previous one returns to **Ignore** and your other **Join** choices stay in place. URLs are read-only here.
2. **Verify** · Choose **Review join**. In **Verify access**, select a method and choose which URLs to transfer. Review each full address and autofill rule, even when passwords match. URLs that need verification start unchecked and stay skipped until you select them. For automatic joins, also choose what to do with TOTP keys, passkeys and custom fields.
3. **Confirm** · Choose **Review changes**. Check what each login contributes, which transfers were skipped and what happens to the originals. In the automatic join diagram, approve each protected login you want to archive.

| Method | How to apply the changes |
| --- | --- |
| **Automatic** (default) | Follow the arrows to the kept login. Review each original’s status and any warnings on its card. Check the counts before confirming the local join. |
| **Manual** | Use the checklist to edit your login in Bitwarden. Copy each approved URL, set its match rule and review **Archive candidates** yourself. |

Embedded credentials in a URL stay masked until you use the eye beside the address. Manual copying includes those credentials, so reveal the protected addresses you want to copy first. Clipboard history may retain them.

In the automatic preview, expand the URL count for full addresses and match rules. Open **Checks** to see whether usernames, passwords and access settings match in the export and to review active keys and backups. **Details** shows modification dates, ignored logins and backup field names.

<details>
<summary><strong>Switching from automatic to manual review</strong></summary>

Switching methods preserves unchecked custom fields and clears key choices. Returning to login selection resets all transfer choices. The manual checklist uses the main login in the original export. If you copied one of two new URLs locally and then verify both URLs in manual review, the checklist still shows both. The online login hasn’t changed.

</details>

> [!IMPORTANT]
> Before archiving or deleting a source in Bitwarden, save and test the main login. Check the source for attachments and edits made since the export. If either login has changed online, start with a fresh export.

### Choose what happens to the originals

For automatic joins, the menu above the diagram controls what happens to sources that pass the [join safeguards](#why-a-login-stays).

| Choice | What happens to each eligible source |
| --- | --- |
| **Archive duplicates** (default) | The app marks ordinary duplicates for archiving. If a card offers **Keep active** or **Archive**, choose **Archive** to include it. Archived logins keep their keys in the encrypted export and future scans skip them. |
| **Keep duplicates active** | The main login receives approved copies. The original remains active and can appear in future scans. |
| **Remove duplicates from export** | Choose **Review removal**. Check which logins the new export will omit, then confirm the count on the **Join and remove** button. The kept login retains its fields. |

[Bitwarden Archive](https://bitwarden.com/help/managing-items/#archive) requires a paid plan and keeps archived items out of normal search and autofill. If your plan lacks Archive, choose **Keep duplicates active**.

The preview distinguishes newly archived items from the total archived. When the join only copies data, choose **Apply local join**. **Back** preserves **Keep duplicates active** and clears removal choices. To remove a source, select that option again and confirm the updated preview.

#### Read the join diagram

The confirmation diagram updates as you change a choice. Large joins appear in groups of up to four originals, all in one scroll. Each group points to the same kept login. The footer counts the whole join.

- **Solid arrows** show what the kept login will receive. In narrow windows, the list moves inside the source card under **To kept login**. Each **Shared URL** has the same number on all its contributors. The total counts each new URL once across the entire join. If one login repeats an identical URL record, its card shows how many copies are combined or already present. Expand the URL list to check the addresses and match rules.
- **Custom field details** shows which field numbers will be copied, renamed, shared, skipped or blocked. Field numbers refer to the original order on each source. The same breakdown appears in **Progress** after the join.
- **Passkey numbers** match **Verify access**. A source that shares a new backup or uses an existing one says so on its card. It adds no extra hidden field for that key.
- **Notes 1 of 2** and **Notes 2 of 2** show the order in which the app will append the notes, even if you approved the lower card first.
- **Dashed arrows** lead to **Archive** or **Remove from export**. The destination lists the affected originals in that group. Archiving keeps the entire login, including its keys. Removal excludes it from the new export.
- **Source cards** show the outcome for each original. A login can contribute a key and still stay active. Warnings explain what won’t transfer and why a login needs protection.
- **Removal details** distinguish data that would disappear with the source from matching data already on the kept login. Different notes or custom fields block removal.
- **Nothing copied** means the source adds no new data. Check its status to see what happens to the original.

After the join, **Progress** shows up to four sources per page. It lists skipped URL counts, TOTP keys and passkeys under the diagram using the same numbers as **Verify access**.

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
| Different or missing usernames | The source stays active. Its keys stay on the original login. Check each new URL before adding it to the kept login. |
| Conflicting match rules for one URL or different [HTTP authentication settings](https://bitwarden.com/help/basic-auth-autofill/) | The app blocks the transfer and keeps the source. Verifying the URL cannot override the conflict. |
| Newer source, missing or invalid date, or missing time zone | The source stays active so you can check which login is current. |
| Missing, invalid or repeated ID on either login | **Open in Bitwarden** is unavailable for the affected login. Manual review excludes the source from **Archive candidates**. |
| Local edits to a source | Manual review skips its transfers. Use **Undo** or open a fresh export. |
| Different password reprompt settings | Verify each new URL separately. Keys stay on their original logins and the source stays active. |
| TOTP key | Removal requires an exact match with the final active key, approval for that login and all other safety checks. A backup alone never allows removal. |
| Passkeys | Copy every passkey as active or as a backup, then approve archiving separately. The app never removes a login with passkeys. |
| Different notes or custom fields | The app blocks removal. Choose how to copy fields in **Verify access**. Notes copy only when you approve archiving. |
| Other data the join can’t preserve | The source stays active, even if you back up every key. |

### Copy fields and keys

In **Verify access**, select a source to compare both usernames and passwords side by side. Use the eye beside either password to reveal it independently. Press **Esc** or switch sources to hide both passwords.

Green checks mark matching values. A password match can appear alongside a warning about different access settings. For URLs, the full address, autofill rule and additional properties must match.

TOTP numbers stay the same within a duplicate group when you change the kept login or ignore a source. Matching numbers mean the exported configurations are identical.

Passkeys are numbered across the join, starting with the kept login. The same number means every exported field matches. The order of object properties makes no difference. Two passkeys for the same site can have different numbers. Use the eye beside a passkey to reveal its full record, including private key material. Press **Esc**, switch sources or leave the window to hide it again.

Open **Entry details** to inspect individual values. Sensitive values start masked. Switching sources preserves your choices. When sources share a proposed URL and rule, checking or unchecking it applies to all the contributors.

Automatic joins leave keys unchanged by default. Choose backups on each TOTP or passkey separately. Each backup option names the kept login and shows **(Hidden custom field)**. The kept login’s existing active keys are never overwritten. The export can’t tell you which keys still work.

<details>
<summary><strong>Notes and custom fields</strong></summary>

Verify the source’s URLs and account for its TOTP and passkeys first. Expand **Custom fields** to see each login’s fields under its name. Matching fields and conflicts appear side by side. A dash means that login has no field on that row. You can reveal each field separately.

Eligible fields start checked. Uncheck any field to skip it. A yellow **Skipped** label appears beside the field, and the source stays active. The other checked fields still copy. The source keeps all its originals.

![One field checked and one skipped on Travel tablet. The yellow warning explains why the tablet stays active.](docs/screenshots/custom-field-skipped.png)

Choices apply to each source separately. If another source has an identical field checked, the kept login still receives one copy.

The app skips identical fields. If two fields share a name but differ, it leaves the kept field untouched and adds a numbered copy, such as **Plan (2)**. Reveal the incoming field to see the proposed name. The copy keeps its type and value.

**Unnamed fields** copy as they are. Different unnamed fields stay separate, and identical copies are reused. An oversized new field blocks the whole set of fields from that source and keeps it active.

The app skips duplicate notes and appends new notes after a blank line. Oversized notes keep the source active.

If two notes fit individually but exceed the limit together, you can archive one source and still copy fields from both. Switching a source back to **Keep active** clears approvals that depended on its notes. Field choices stay the same.

</details>

<details>
<summary><strong>Active and backup TOTP keys</strong></summary>

- **Use as active TOTP** · First check that both logins belong to the same account. Each source starts at **Leave unchanged**. When you select a key, the kept login shows the planned change and its source, even when you switch to another login.
- **Copy backup to…** · Back up another eligible key once the kept login has an active key or you select one. Clearing a newly selected active key clears any backups that depend on it.
- **Share backup on…** · Reuse a matching key selected in this join. Each source needs its own selection and archive approval.
- **Use existing backup on…** · Reuse a key saved in an earlier join without adding another field. Approve archiving the source separately.

**Invalid TOTP** means the setup field contains only whitespace. The app keeps that login for review and leaves the field unchanged.

</details>

<details>
<summary><strong>Active and backup passkeys</strong></summary>

In **Verify access**, choose an action for each passkey and check which passkey the kept login will use for sign-in. The source keeps its original passkeys and stays active unless it qualifies for archiving and you approve it in the next step.

| Action | What happens on the kept login |
| --- | --- |
| **Don’t copy** | The default. Nothing is copied. |
| **Copy for sign-in** | Copies one complete credential for sign-in. [Bitwarden supports one passkey per login](https://bitwarden.com/help/storing-passkeys/). The app never replaces an existing passkey. The passkey’s site must match an HTTPS website on both logins in the original export. Websites added during this session cannot qualify a key. |
| **Copy backup to…** | Stores the exported record as JSON in a [hidden custom field](https://bitwarden.com/help/custom-fields/). A hidden backup can’t sign in. |
| **Use existing backup on…** or **Share backup on…** | Uses a matching backup already on the kept login or one selected in this join. No extra field is added. |

To switch active passkeys, first set the current choice to **Don’t copy** or choose a backup option. Verify that the passkey belongs to the same account and test sign-in after import before relying on the copy.

</details>

The first source you select for a shared TOTP or passkey backup supplies the hidden field. If you clear its selection, another selected source supplies the copy. If a checked custom field already contains the same app-generated backup, the kept login receives one copy. The field shows **Shared** in the comparison.

**Before archiving a source**, account for every key and verify its websites. Choose **Archive** on each card that needs your approval. Changing the action or going back clears archive approvals. A hidden backup never authorizes permanent removal.

> [!IMPORTANT]
> **Hidden backups can’t sign in or generate codes in Bitwarden.** Keep the original login and [unarchive it](https://bitwarden.com/help/managing-items/#archive) when needed. [Older exported passkeys](https://bitwarden.com/help/export-your-data/) may have stale counters, so a saved copy may stop working.
>
> Hidden fields use the vault’s existing encryption. They can be revealed or [autofilled into matching website fields](https://bitwarden.com/help/auto-fill-custom-fields/). Random field names reduce accidental matches. Only back up keys for the same account.

### Check and undo changes

| Open | What to check |
| --- | --- |
| **Progress** | Select an automatic join to see what it copied, archived, removed or left active. The tab counts joins applied this session. |
| **Archived** | Review originals, newest first, including items archived before you opened the vault. Trash and removed items are excluded. |
| **All items** | Check the **Status** column for **Active**, **Archived** or **In trash**. Only active logins can be selected for a join. |
| **View JSON** | Inspect the current vault from any tab, even before the first join. Sensitive values start masked. |
| **Compare JSON** | After a join, compare local edits with the original export. Clear **Only changes** to see both versions in full. |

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

If the working JSON lacks `encrypted` or `folders`, the export dialog shows the defaults added before encryption. The app preserves any existing folders.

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
- **Sensitive data.** Use the eye icons or select masked lines in **View JSON** or **Compare JSON** to reveal individual values. **Reveal all** applies to the current item, duplicate group or JSON page. Use **Hide all** or **Esc** to mask values again. Closing the dialog, changing pages or switching away from the app also hides them.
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
