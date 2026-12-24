import "../../scripts/electronEnvironment.mjs";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import test from "node:test";
import { _electron as electron } from "playwright-core";
import { runCryptoInWorker } from "../../electron/cryptoWorker.ts";

async function launch(t) {
  const profile = await mkdtemp(join(tmpdir(), "vault-ui-"));
  let app;
  t.after(async () => {
    // A failed assertion can leave unsaved demo changes blocking app.close().
    if (app && !t.passed) await app.evaluate(({ BrowserWindow }) => {
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.once("will-prevent-unload", event => event.preventDefault());
      }
    });
    await app?.close();
    await rm(profile, { recursive: true, force: true });
  });
  app = await electron.launch({
    executablePath: (await import("electron")).default,
    args: [`--user-data-dir=${profile}`, "."],
    chromiumSandbox: true,
    timeout: 20000,
  });
  const page = await app.firstWindow({ timeout: 10000 });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.name));
  t.after(() => assert.deepEqual(errors, []));
  const button = (name, scope = page) => scope.getByRole("button", { name, exact: typeof name === "string" });
  const option = name => page.locator('[data-slot="select-content"][data-open]').getByRole("option", { name });
  const box = name => page.getByRole("checkbox", { name });
  const dialog = page.getByRole("dialog");
  const choose = (login, action) => action === "Keep"
    ? button(`Keep ${login}`, dialog).click()
    : box(`Join ${login}`).click();
  const expand = () => page.locator('[data-slot="accordion-trigger"]').first().click();
  await button("Try the demo vault").waitFor();
  assert.equal(page.url(), "vault://app/index.html");
  const unlock = async (file, password) => {
    await page.locator("input[type=file]").setInputFiles(file);
    await page.locator("#export-password").fill(password);
    await button("Unlock vault").click();
  };
  const save = async password => {
    // Only replace the OS file picker. Exercise the real bridge, worker and filesystem.
    const target = join(profile, "export.json");
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ filePath, canceled: false });
    }, target);
    await button("Export vault").click();
    const inputs = dialog.locator('input[type="password"]');
    await inputs.nth(0).fill(password);
    await inputs.nth(1).fill(password);
    await button("Export encrypted JSON").click();
    await dialog.getByText("Vault exported successfully").waitFor();
    await button("Done").click();
    return target;
  };
  return { page, button, box, option, dialog, choose, expand, unlock, save };
}

test("demo review, protected archive, masked comparison, encrypted save, Undo and reopen", async t => {
  const { page, button, box, option, dialog, choose, expand, unlock, save } = await launch(t);
  let scans = 0;
  page.on("worker", worker => {
    if (worker.url().includes("duplicateWorker")) scans++;
  });
  await button("Try the demo vault").click();
  assert.equal(await page.locator("#export-password").getAttribute("type"), "password");
  await button("Unlock vault").click();
  await button("All items 5").waitFor();
  const vaultSearch = page.getByLabel("Search vault");
  await vaultSearch.fill("same-domain");
  await page.getByText("1 of 5 items").waitFor();
  assert.equal(scans, 0);
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await button("All items 5").click();
  assert.equal(await vaultSearch.inputValue(), "same-domain");
  await button("Clear search").click();
  await button("Duplicates 1").click();
  const search = page.getByLabel("Search duplicates");
  await search.fill("no-match-here");
  await page.getByText("No matching duplicate groups.").waitFor();
  assert.ok(await button("Duplicates 1").isVisible());
  await search.fill("protected");
  await page.getByText("1 of 1 group · 4 logins · 2 protected").waitFor();
  await search.fill("");
  await expand();
  assert.equal(scans, 1);

  const comparison = page.getByRole("region", { name: "Login comparison" });
  await page.getByText("Different TOTP keys").waitFor();
  await comparison.getByRole("columnheader", { name: /TOTP/ }).waitFor();
  await comparison.getByRole("columnheader", { name: /Passkeys/ }).waitFor();
  const protectedRow = comparison.getByRole("row", { name: /Demo protected login.*Key 2/ });
  await protectedRow.getByRole("cell", { name: "1", exact: true }).waitFor();
  assert.equal(await protectedRow.getByText("Passkey", { exact: true }).count(), 0);
  const hidden = button(/^Reveal password for /, comparison);
  assert.equal(await hidden.count(), 4);
  await hidden.first().click();
  await hidden.first().click();
  assert.equal(await button(/^Hide password for /, comparison).count(), 2);
  await page.keyboard.press("Escape");
  assert.equal(await hidden.count(), 4);
  await button("Reveal all").click();
  await button("Hide all").waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await button("Reveal all").waitFor();
  await box("Only differences").click();
  await comparison.getByText("Additional data").waitFor();
  assert.equal(await hidden.count(), 0);

  await button("Join").click();
  await page.getByRole("dialog", { name: "Choose the login to keep" }).waitFor();
  await choose("Demo similar-domain login", "Keep");
  await choose("Demo main login", "Join");
  await button("Change login to keep").click();
  await choose("Demo main login", "Keep");
  await page.getByRole("dialog", { name: "Choose logins to join" }).waitFor();
  assert.ok(await button("Review join").isDisabled());
  assert.equal(await box(/^Join /).count(), 3);
  await choose("Demo similar-domain login", "Join");
  await button("Review join").click();
  await dialog.getByRole("status").getByText("0 websites to add. 2 skipped.").waitFor();
  assert.equal(await dialog.getByText("Skipped", { exact: true }).count(), 2);
  assert.equal(await box(/checked this destination/).count(), 2);
  assert.equal(await dialog.getByText(/Expands where this login can autofill/).count(), 0);
  await button("Back").click();
  await choose("Demo similar-domain login", "Ignore");
  await choose("Demo same-domain login", "Join");
  await choose("Demo protected login", "Join");
  await dialog.getByText("TOTP · Passkey").waitFor();
  const fieldInfo = button(/Which fields won’t transfer from Demo protected login/);
  await fieldInfo.hover();
  await page.getByRole("tooltip").getByText("item.syntheticMetadata").waitFor();
  await button("Review join").click();
  await page.getByRole("dialog", { name: "Verify access" }).waitFor();
  await dialog.getByText(/Keys differ. Only copy keys for this account/).waitFor();
  await dialog.getByText(/Demo same-domain login \(TOTP\)/).waitFor();
  assert.equal(await dialog.getByText(/Contains TOTP|These sources use TOTP/).count(), 0);
  assert.equal(await dialog.getByText(/Local copy only/).count(), 0);
  assert.equal(await button("Automatic join").getAttribute("aria-pressed"), "true");
  await button("Manual join").click();
  const destinations = box(/checked this destination/);
  await destinations.first().waitFor();
  assert.equal(await destinations.count(), 2);
  await destinations.first().click();
  await button("Review changes").click();
  await dialog.getByText(/URL requires verification/).waitFor();
  await button("Back").click();
  await destinations.last().click();
  await button("Review changes").click();
  await button("Copy all URLs").waitFor();
  await dialog.getByText("Keep both logins active").waitFor();
  assert.equal(await dialog.getByText(/Archive candidates/).count(), 0);
  await button("Back").click();
  await button("Automatic join").click();
  const active = dialog.getByRole("combobox", { name: "TOTP for Demo same-domain login" });
  const backup = dialog.getByRole("combobox", { name: "TOTP for Demo protected login" });
  assert.equal(await active.innerText(), "Leave unchanged");
  await active.press("Enter");
  await page.locator('[role="option"]:focus').waitFor();
  assert.ok(await option(/Save as hidden field/).isDisabled());
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.getByRole("listbox").waitFor({ state: "hidden" });
  assert.equal(await active.innerText(), "Use as active TOTP");
  await backup.click();
  assert.ok(await option(/Use as active TOTP/).isDisabled());
  await option("Save as hidden field").click();
  await dialog.getByText(/1 hidden field to add/).waitFor();
  await active.click();
  await option("Leave unchanged").click();
  assert.equal(await backup.innerText(), "Leave unchanged");
  assert.equal(await dialog.getByText(/hidden field to add/).count(), 0);
  await active.click();
  await option("Use as active TOTP").click();
  await backup.click();
  await option("Save as hidden field").click();
  const passkeyAction = dialog.getByRole("combobox", { name: "Passkey for Demo protected login" });
  await passkeyAction.click();
  await option("Use as active passkey").click();
  await button("Review changes").click();
  await dialog.getByText("Copy from Demo protected login").waitFor();
  await dialog.getByText("Demo protected login stays active").waitFor();
  assert.equal(await box(/Archive Demo protected login/).count(), 0);
  await button("Back").click();
  await passkeyAction.click();
  await option("Save as hidden field").click();
  await dialog.getByText(/2 hidden fields to add/).waitFor();
  const backupNotice = dialog.getByText(/autofilled into matching website fields/);
  assert.equal(await backupNotice.count(), 0);
  await button("Review changes").click();
  await dialog.getByText("Local copy only · Undo available").waitFor();
  assert.equal(await backupNotice.count(), 0);
  const confirm = box(/verified the websites/);
  const apply = button("Apply join locally");
  const action = dialog.getByRole("combobox", { name: "Original logins" });
  const archive = box(/Archive Demo same-domain login/);
  const removal = box(/Remove Demo same-domain login/);
  assert.equal(await action.innerText(), "Archive duplicates");
  await dialog.getByText("Stays active", { exact: true }).waitFor();
  const websites = button("2 websites", dialog);
  await websites.click();
  await dialog.getByText("https://secure.example.com").waitFor();
  await websites.click();
  assert.ok(!await archive.isChecked());
  assert.equal(await box(/Archive Demo protected login/).count(), 0);
  await dialog.getByText("5 → 5 items · 0 removed").waitFor();
  await dialog.getByText("Demo protected login · 1 passkey + 1 TOTP key → 2 new hidden fields").waitFor();
  const details = button("Details and 1 ignored login");
  assert.equal(await details.getAttribute("aria-expanded"), "false");
  await details.click();
  await dialog.getByText(/Demo protected login → TOTP backup/).waitFor();
  await dialog.getByText(/Demo protected login → Passkey backup/).waitFor();
  await dialog.getByText("Ignored · Demo similar-domain login").waitFor();
  await details.click();
  await confirm.click();
  assert.ok(await apply.isEnabled());
  await archive.click();
  assert.ok(await apply.isDisabled());
  await dialog.getByText("Will be archived").waitFor();
  await confirm.click();
  await action.click();
  await option("Remove duplicates from export").click();
  assert.ok(!await removal.isChecked());
  assert.equal(await box(/Remove Demo protected login/).count(), 0);
  assert.ok(await apply.isDisabled());
  await removal.click();
  await dialog.getByText("Will be removed").waitFor();
  await dialog.getByText("5 → 4 items · 1 removed").waitFor();
  await button("Back").click();
  assert.equal(await backup.innerText(), "Save as hidden field");
  await button("Review changes").click();
  assert.equal(await action.innerText(), "Archive duplicates");
  assert.ok(!await archive.isChecked());
  assert.ok(!await confirm.isChecked());
  await confirm.click();
  await archive.click();
  assert.ok(!await confirm.isChecked());
  assert.ok(await apply.isDisabled());
  await dialog.getByText("Demo protected login stays active").waitFor();
  const summary = "5 → 4 active · 1 archived · 5 total · 0 removed";
  await dialog.getByText(summary).waitFor();
  await archive.focus();
  await page.keyboard.press("Tab");
  await page.getByRole("tooltip").getByText("Missing from the kept login").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("tooltip").waitFor({ state: "hidden" });
  await confirm.click();
  await apply.click();
  await dialog.waitFor({ state: "hidden" });
  await button(/3 logins/).waitFor();
  if (!await comparison.isVisible()) await expand();
  await button("Reveal all").click();
  await comparison.getByText("Passkey backup", { exact: true }).waitFor();
  await comparison.getByText("TOTP backup", { exact: true }).waitFor();
  assert.equal(await button(/^Hide custom fields/, comparison).count(), 0);
  await button("Hide all").click();
  await button("All items 5").click();
  await page.getByText("Unexported changes · " + summary).waitFor();
  const archivedRow = page.getByRole("row", { name: /Demo same-domain login Archived/ });
  await archivedRow.waitFor();
  assert.equal(await page.getByText("Archived", { exact: true }).count(), 1);
  await page.getByRole("cell", { name: "Demo protected login", exact: true }).waitFor();

  await button("Compare JSON").click();
  const region = dialog.getByRole("region", { name: "JSON comparison" });
  await region.getByText(/Demo same-domain login · Archived/).waitFor();
  assert.equal(await region.getByRole("heading", { name: /Removed items/ }).count(), 0);
  await dialog.getByText(/0 items removed/).waitFor();
  await region.getByText(/"archivedDate": "••••••••"/).waitFor();
  const masked = button(/^Reveal /, region);
  await masked.first().waitFor();
  assert.equal(await button(/^Hide /, region).count(), 0);
  await masked.first().click();
  await page.keyboard.press("Escape");
  await masked.first().waitFor();
  assert.equal(await button(/^Hide /, region).count(), 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  await button("Export vault").click();
  await dialog.getByText(/including 1 archived item/).waitFor();
  await dialog.getByText(/Importing won’t archive existing logins/).waitFor();
  await button("Encryption details").press("Enter");
  await dialog.getByText(/Argon2id/).waitFor();
  await button("Export encrypted JSON").waitFor();
  await button("Cancel").click();
  await button("Close vault").click();
  await button("Discard and close vault").waitFor();
  await button("Cancel").click();

  const password = "Synthetic demo export";
  const target = await save(password);
  const saved = await runCryptoInWorker({ mode: "decrypt", json: await readFile(target, "utf8"), password });
  assert.ok(saved.ok);
  const { items } = JSON.parse(saved.value);
  const main = items.find(item => item.name === "Demo main login");
  const source = items.find(item => item.name === "Demo protected login");
  const archived = items.find(item => item.name === "Demo same-domain login");
  assert.equal(items.length, 5);
  assert.ok(Date.parse(archived.archivedDate) && archived.login.totp === main.login.totp);
  assert.ok(!main.archivedDate && !source.archivedDate);
  assert.equal(source.login.fido2Credentials.length, 1);
  assert.ok(!main.login.fido2Credentials?.length);
  const passkey = main.fields.find(field => field.name.startsWith("Passkey backup"));
  assert.ok(passkey.type === 1 && isDeepStrictEqual(JSON.parse(passkey.value), source.login.fido2Credentials[0]));
  const field = main.fields.find(field => field.name.startsWith("TOTP backup"));
  assert.ok(field.type === 1 && field.value === source.login.totp && field.value !== main.login.totp);
  await page.getByText("Exported · " + summary).waitFor();
  await button("Undo").click();
  await button("All items 5").waitFor();
  await page.getByText("Demo same-domain login", { exact: true }).waitFor();
  assert.equal(await archivedRow.count(), 0);
  assert.equal(await button("Compare JSON").count(), 0);
  await button("Duplicates 1").click();
  await button(/4 logins/).waitFor();
  await button("Close vault").click();
  await button("Discard and close vault").waitFor();
  assert.equal(await dialog.getByText("Local changes").count(), 0);
  await button("Discard and close vault").click();
  await unlock(target, password);
  await button("All items 5").waitFor();
  await page.getByText("Demo protected login", { exact: true }).waitFor();
  await archivedRow.waitFor();
  await button("Duplicates").click();
  await button(/3 logins/).waitFor();
});

test("multiple passkeys demo keeps hidden field counts separate from per-login archive approvals", async t => {
  const { page, button, box, option, dialog, choose, expand } = await launch(t);
  await button("Try the demo vault").click();
  assert.ok(await page.getByRole("radio", { name: "Everyday duplicates" }).isChecked());
  await page.getByRole("radio", { name: "Multiple passkeys" }).click();
  await page.getByRole("radio", { name: "Multiple passkeys", checked: true }).waitFor();
  await button("Unlock vault").click();
  await button("All items 4").waitFor();
  await page.getByRole("row", { name: /Travel tablet 2 custom fields/ }).waitFor();
  assert.equal(await page.getByText("0 custom fields").count(), 0);
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await expand();
  await page.getByRole("rowheader", { name: /Travel tablet.*2 custom fields/ }).waitFor();
  await button("Join").click();
  await choose("Main account", "Keep");
  for (const name of ["Work laptop", "Personal phone", "Travel tablet"]) await choose(name, "Join");
  await dialog.getByRole("region", { name: "Travel tablet" }).getByText("2 custom fields").waitFor();
  assert.equal(await dialog.getByText(/Device label|Travel reference|Synthetic reference/).count(), 0);
  await button("Review join").click();
  for (const url of await box(/checked this destination/).all()) await url.click();
  await dialog.getByRole("combobox", { name: "TOTP for Personal phone" }).click();
  await option("Save as hidden field").click();
  const passkeys = dialog.getByRole("combobox", { name: /^Passkey for / });
  assert.equal(await passkeys.count(), 4);
  for (const key of await passkeys.all()) {
    assert.equal(await key.innerText(), "Leave unchanged");
    await key.click();
    assert.ok(await option(/Use as active passkey.*already has/).isDisabled());
    await option("Save as hidden field").click();
  }
  await dialog.getByText(/5 hidden fields to add/).waitFor();
  await button("Review changes").click();
  const fields = dialog.getByText("Add 5 hidden fields to Main account");
  await fields.waitFor();
  await dialog.getByText("Work laptop · 2 passkeys → 2 new hidden fields").waitFor();
  await dialog.getByText("Personal phone · 1 passkey + 1 TOTP key → 2 new hidden fields").waitFor();
  await dialog.getByText("Travel tablet · 1 passkey → 1 new hidden field").waitFor();
  const tablet = box(/Archive Travel tablet.*Copy notes and 2 custom fields to Main account\./);
  assert.ok(!await tablet.isChecked());
  assert.equal(await dialog.getByText("Stays active", { exact: true }).count(), 3);
  await box(/Archive Work laptop/).click();
  await dialog.getByText("Will be archived").waitFor();
  await dialog.getByText("4 → 3 active · 1 archived · 4 total · 0 removed").waitFor();
  await box(/Archive Personal phone/).click();
  assert.equal(await dialog.getByText("Will be archived").count(), 2);
  assert.ok(await fields.isVisible());
  await box(/verified the websites/).click();
  await tablet.click();
  await dialog.getByText("4 → 1 active · 3 archived · 4 total · 0 removed").waitFor();
  assert.ok(await button("Apply join locally").isDisabled());
  await tablet.click();
  await dialog.getByText("4 → 2 active · 2 archived · 4 total · 0 removed").waitFor();
  await box(/verified the websites/).click();
  await button("Apply join locally").click();
  await button(/2 logins/).waitFor();
  await button("All items 4").click();
  await page.getByRole("row", { name: /Main account 5 custom fields/ }).waitFor();
  for (const name of ["Work laptop", "Personal phone"]) {
    await page.getByRole("row", { name: new RegExp(name + " Archived") }).waitFor();
  }
  assert.equal(await page.getByText("Archived", { exact: true }).count(), 2);
  await button("Undo").click();
  assert.equal(await page.getByText("5 custom fields").count(), 0);
  await page.getByRole("row", { name: /Travel tablet 2 custom fields/ }).waitFor();
  await button("Duplicates 1").click();
  await button(/4 logins/).waitFor();
});

test("archive, export, then remove shows restoration counts only on Reset", async t => {
  const { button, box, dialog, page, choose, expand, unlock, save } = await launch(t);
  const items = ["Main", "First", "Second", "Previously archived"].map(name => ({
    name, type: 1, id: crypto.randomUUID(), revisionDate: "2026-01-01T00:00:00Z",
    login: { username: "sample", password: "synthetic", uris: [{ uri: "https://example.com", match: 0 }] },
  }));
  items[3].archivedDate = "2026-02-01T00:00:00Z";
  const password = "Synthetic archive test";
  const file = await runCryptoInWorker({ mode: "encrypt", json: JSON.stringify({ items }), password });
  assert.ok(file.ok);
  await unlock({ name: "test.json", mimeType: "application/json", buffer: Buffer.from(file.value) }, password);
  await button("Duplicates").click();
  for (const source of ["First", "Second"]) {
    await button("Duplicates 1").waitFor();
    await expand();
    await button("Join").click();
    await choose("Main", "Keep");
    await choose(source, "Join");
    await button("Review join").click();
    await button("Review changes").click();
    if (source === "First") {
      await dialog.getByText(/3 → 2 active · 1 newly archived · 0 removed/).waitFor();
      await dialog.getByText(/4 total items · 2 archived overall/).waitFor();
    } else {
      await dialog.getByRole("combobox", { name: "Original logins" }).click();
      await page.getByRole("option", { name: "Remove duplicates from export" }).click();
      await dialog.getByText(/2 → 1 active · 0 newly archived · 1 removed/).waitFor();
    }
    await box(/verified the websites/).click();
    await button("Apply join locally").click();
    if (source === "First") await save(password);
  }
  await button("Duplicates 0").waitFor();
  await button("Close vault").click();
  await dialog.getByText(/discard your unexported changes/).waitFor();
  assert.equal(await dialog.getByText(/Local changes|Items to unarchive|Removed items to restore/).count(), 0);
  await button("Cancel").click();
  await button("Reset changes").click();
  await dialog.getByText("Items to unarchive").waitFor();
  await dialog.getByText("Removed items to restore").waitFor();
  await button("Reset changes", dialog).click();
  await button("All items 4").click();
  assert.equal(await page.getByText("Archived", { exact: true }).count(), 1);
  await page.getByText(/Original vault restored/).waitFor();
  await button("Close vault").click();
  await button("Discard and close vault").click();
});

test("copy notes and a hidden field alongside passkeys and TOTP and export the intact archive", async t => {
  const { page, button, box, option, dialog, choose, expand, unlock, save } = await launch(t);
  const items = ["Main", "Source"].map((name, i) => ({
    id: crypto.randomUUID(), name, type: 1, revisionDate: "2026-01-01T00:00:00Z",
    notes: `synthetic-note-${i}`,
    fields: i ? [{ name: "Extra", type: 1, value: "synthetic-field-value", linkedId: null }] : [],
    login: {
      username: "sample", password: "synthetic", totp: `synthetic-totp-${i}`,
      uris: [{ uri: i ? "https://account.example.com" : "https://example.com", match: 0 }],
      fido2Credentials: i ? [1, 2].map(n => ({
        credentialId: `passkey-fixture-id-${n}`, keyValue: `passkey-fixture-key-${n}`,
        userHandle: `passkey-fixture-handle-${n}`, rpId: "example.com", counter: "0",
        keyType: "public-key", keyAlgorithm: "ECDSA", keyCurve: "P-256", discoverable: "true",
        creationDate: "2025-01-01T00:00:00.000Z",
      })) : [],
    },
  }));
  const password = "Synthetic passkey test";
  const file = await runCryptoInWorker({ mode: "encrypt", json: JSON.stringify({ items }), password });
  assert.ok(file.ok);
  await unlock({ name: "test.json", mimeType: "application/json", buffer: Buffer.from(file.value) }, password);
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await expand();
  const comparison = page.getByRole("region", { name: "Login comparison" });
  await comparison.getByRole("columnheader", { name: /Passkeys/ }).waitFor();
  await button("Reveal all").click();
  await button("Hide all").waitFor();
  assert.equal(await comparison.getByText(/passkey-fixture-/).count(), 0);

  await button("Join").click();
  await choose("Main", "Keep");
  await choose("Source", "Join");
  await dialog.getByText("1 custom field", { exact: true }).waitFor();
  await button("Review join").click();
  const first = dialog.getByRole("combobox", { name: "Passkey for Source · Passkey 1" });
  const second = dialog.getByRole("combobox", { name: "Passkey for Source · Passkey 2" });
  assert.equal(await first.innerText(), "Leave unchanged");
  await box(/checked this destination/).click();
  await button("Review changes").click();
  await dialog.getByText("Source stays active").waitFor();
  assert.equal(await dialog.getByRole("combobox", { name: "Original logins" }).count(), 0);
  await button("Back").click();
  await second.click();
  await option("Use as active passkey").click();
  await button("Manual join").click();
  assert.equal(await second.count(), 0);
  await button("Automatic join").click();
  assert.equal(await second.innerText(), "Leave unchanged");
  await second.click();
  await option("Use as active passkey").click();
  await dialog.getByRole("combobox", { name: "TOTP for Source" }).click();
  await option("Save as hidden field").click();
  await button("Review changes").click();
  await dialog.getByText("Source stays active").waitFor();
  assert.equal(await box(/Archive Source/).count(), 0);
  await button("Back").click();
  await first.click();
  assert.ok(await option(/Use as active passkey.*Clear the other/).isDisabled());
  await option("Save as hidden field").click();
  await button("Review changes").click();
  await dialog.getByText("Copy from Source · Passkey 2").waitFor();
  await dialog.getByText("Add 2 hidden fields").waitFor();
  const archive = box(/Archive Source.*Copy notes and 1 custom field to Main\./);
  assert.ok(!await archive.isChecked());
  await box(/verified the websites/).click();
  await archive.click();
  assert.ok(await button("Apply join locally").isDisabled());
  await button("Back").click();
  assert.equal(await first.innerText(), "Save as hidden field");
  assert.equal(await second.innerText(), "Use as active passkey");
  await button("Review changes").click();
  assert.ok(!await archive.isChecked());
  await archive.click();
  await dialog.getByText("2 → 1 active · 1 archived · 2 total · 0 removed").waitFor();
  const sensitive = /passkey-fixture-|synthetic-(totp|note|field)-/;
  assert.equal(await dialog.getByText(sensitive).count(), 0);
  await box(/verified the websites/).click();
  await button("Apply join locally").click();
  await dialog.waitFor({ state: "hidden" });
  await button("Compare JSON").click();
  await dialog.getByRole("region", { name: "JSON comparison" }).waitFor();
  assert.equal(await dialog.getByText(sensitive).count(), 0);
  await page.keyboard.press("Escape");

  const target = await save(password);
  const saved = await runCryptoInWorker({ mode: "decrypt", json: await readFile(target, "utf8"), password });
  assert.ok(saved.ok);
  const [kept, archived] = JSON.parse(saved.value).items;
  items[0].login.uris.push(...items[1].login.uris);
  items[0].login.fido2Credentials = [items[1].login.fido2Credentials[1]];
  assert.ok(isDeepStrictEqual(kept.login, items[0].login));
  assert.ok(Date.parse(archived.archivedDate) && isDeepStrictEqual(archived, { ...items[1], archivedDate: archived.archivedDate }));
  assert.ok(kept.notes === items[0].notes + "\n\n" + items[1].notes);
  assert.equal(kept.fields.length, 3);
  assert.ok(kept.fields.some(field => isDeepStrictEqual(field, items[1].fields[0])));
  assert.ok(kept.fields.some(field => field.type === 1 && field.value === items[1].login.totp));
  assert.ok(kept.fields.some(field => field.type === 1 && field.value === JSON.stringify(items[1].login.fido2Credentials[0])));
});

test("a conflicting key can only be backed up and never permits removing its source", async t => {
  const { button, dialog, page, choose, expand, box, option } = await launch(t);
  await button("Try the demo vault").click();
  await button("Unlock vault").click();
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await expand();
  await button("Join").click();
  await choose("Demo protected login", "Keep");
  await choose("Demo same-domain login", "Join");
  await button("Review join").click();
  const dropdown = dialog.getByRole("combobox", { name: "TOTP for Demo same-domain login" });
  await dropdown.click();
  assert.ok(await page.getByRole("option", { name: /Use as active TOTP/ }).isDisabled());
  await option("Save as hidden field").click();
  await button("Manual join").click();
  assert.equal(await dropdown.count(), 0);
  await button("Automatic join").click();
  assert.equal(await dropdown.innerText(), "Leave unchanged");
  await dropdown.click();
  await option("Save as hidden field").click();
  await button("Review changes").click();
  await dialog.getByText(/URL requires verification/).waitFor();
  await dialog.getByText(/Different TOTP configuration/).waitFor();
  await dialog.getByText("5 → 5 items · 0 removed").waitFor();
  assert.equal(await dialog.getByRole("combobox").count(), 0);
  assert.equal(await box(/Archive Demo|Remove Demo/).count(), 0);
  await button("Back").click();
  await box(/checked this destination/).click();
  await button("Review changes").click();
  const archive = box(/Archive Demo same-domain login/);
  await archive.click();
  const action = dialog.getByRole("combobox", { name: "Original logins" });
  await action.click();
  await page.getByRole("option", { name: "Remove duplicates from export" }).click();
  assert.equal(await box(/Archive Demo|Remove Demo/).count(), 0);
  await dialog.getByText("5 → 5 items · 0 removed").waitFor();
  await action.click();
  await page.getByRole("option", { name: "Archive duplicates" }).click();
  assert.ok(!await archive.isChecked());
  await archive.click();
  await dialog.getByText("5 → 4 active · 1 archived · 5 total · 0 removed").waitFor();
  await box(/verified the websites/).click();
  await button("Apply join locally").click();
  await button("All items 5").click();
  await button("Compare JSON").waitFor();
  await button("Undo").click();
  assert.equal(await button("Compare JSON").count(), 0);
});

test("manual review after a local join still lists both original URLs and warns about attachments", async t => {
  const { page, button, box, dialog, choose, expand, unlock } = await launch(t);
  const items = ["Main", "Source"].map((name, i) => ({
    name, type: 1, id: "aaaaaaaa-1111-4111-8111-11111111111" + i, revisionDate: "2026-01-02T01:02:03Z",
    login: { username: "sample", password: "synthetic", uris: (i ? ["mail.", "account."] : [""])
      .map(prefix => ({ uri: "https://" + prefix + "example.com", match: 0 })) },
  }));
  const password = "Synthetic UI test password";
  const folders = Array.from({ length: 2001 }, (_, i) => ({ id: String(i), name: "Folder " + i }));
  const file = await runCryptoInWorker({ mode: "encrypt", json: JSON.stringify({ items, folders }), password });
  assert.ok(file.ok);
  await unlock({ name: "test.json", mimeType: "application/json", buffer: Buffer.from(file.value) }, password);
  await button("Export vault").click();
  await dialog.getByText("2,001 folders (limit 2,000)").waitFor();
  await button("Cancel").click();
  await button("Duplicates").click();
  const selectPair = async () => {
    await button("Duplicates 1").waitFor();
    await expand();
    await button("Join").click();
    await choose("Main", "Keep");
    await choose("Source", "Join");
  };
  await selectPair();
  await box(/Include https:\/\/account/).click();
  await button("Review join").click();
  await button("Review changes").click();
  await box(/verified the websites/).click();
  await button("Apply join locally").click();
  await dialog.waitFor({ state: "hidden" });
  await selectPair();
  await button("Review join").click();
  await button("Manual join").click();
  await dialog.getByText(/Manual review uses the main login from the original export/).waitFor();
  await button("Review changes").click();
  assert.equal(await dialog.getByRole("button", { name: /^Copy https:/ }).count(), 2);
  await dialog.getByText(/attachments and changes made since the export/).waitFor();
  await button("Done").click();
  await button("Undo").click();
  await selectPair();
  await button("Review join").click();
  await button("Review changes").click();
  await dialog.getByRole("combobox", { name: "Original logins" }).click();
  await page.getByRole("option", { name: "Keep duplicates active" }).click();
  await box(/verified the websites/).click();
  await button("Back").click();
  await button("Review changes").click();
  assert.equal(await dialog.getByRole("combobox", { name: "Original logins" }).innerText(), "Keep duplicates active");
  assert.ok(!await box(/verified the websites/).isChecked());
  assert.ok(await button("Apply join locally").isDisabled());
  await dialog.getByText("2 → 2 items · 0 removed").waitFor();
  await box(/verified the websites/).click();
  await button("Apply join locally").click();
  await selectPair();
  await button("Review join").click();
  await button("Review changes").click();
  await dialog.getByText("2 → 1 active · 1 archived · 2 total · 0 removed").waitFor();
  await box(/verified the websites/).click();
  await button("Apply join locally").click();
  await button("Duplicates 0").waitFor();
  await button("Reset changes").click();
  await dialog.getByText("Items to unarchive").waitFor();
  await button("Reset changes", dialog).click();
  await button("Duplicates 1").waitFor();
  assert.equal(await button("Undo").count(), 0);
});

test("large vault shows protected metadata, pages both JSON views and resets cleanly", async t => {
  const { page, button, box, dialog, choose, expand, unlock } = await launch(t);
  const items = Array.from({ length: 2500 }, (_, index) => ({
    id: String(index), type: 1, name: "Login " + index,
    login: {
      username: "synthetic", password: "synthetic",
      uris: [{ uri: "https://x" + index.toString(36).padStart(3, "0") + ".com", match: 0 }],
    },
  }));
  items[1].login.uris = items[0].login.uris;
  items[0].revisionDate = items[1].revisionDate = "2026-01-02T01:02:03Z";
  items[0].fields = items[1].fields = Array.from({ length: 60 }, (_, i) => ({ name: "Field " + i, value: "synthetic" }));
  items[3].login.uris = items[4].login.uris = items[2].login.uris;
  items[3].extra = { reference: "synthetic" };
  items[4].login.totp = "  ";
  const password = "Synthetic UI test password";
  const file = await runCryptoInWorker({ mode: "encrypt", json: JSON.stringify({ items }), password });
  assert.ok(file.ok);
  await unlock({ name: "test.json", mimeType: "application/json", buffer: Buffer.from(file.value) }, password);
  await button("Duplicates").click();
  await button("Duplicates 2").waitFor();
  assert.equal(await page.locator("main table tbody tr").count(), 0);
  const firstGroup = page.locator('[data-slot="accordion-trigger"]').first();
  assert.match(await firstGroup.innerText(), /Login 2/);
  const sort = page.getByRole("combobox", { name: "Sort duplicate groups" });
  await sort.press("Enter");
  await page.getByRole("option", { name: "Fewest duplicates first" }).waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal(await sort.innerText(), "Fewest duplicates first");
  assert.match(await firstGroup.innerText(), /Login 0/);
  await box("Only differences").click();
  await button(/Login 2.*3 logins/).click();
  await page.getByText("Invalid TOTP", { exact: true }).waitFor();
  await page.getByText("Additional data").waitFor();
  await button("Join").click();
  await choose("Login 2", "Keep");
  await choose("Login 3", "Join");
  await button("Review join").click();
  await button("Manual join").click();
  await button("Review changes").click();
  await dialog.getByText("Keep Login 3 active").waitFor();
  assert.equal(await dialog.getByText(/Archive candidates/).count(), 0);
  await button(/Which fields won’t transfer from Login 3/).hover();
  await page.getByRole("tooltip").getByText("item.extra").waitFor();
  await button("Done").click();
  await expand();
  await page.getByRole("rowheader", { name: /Login 0.*60 custom fields/ }).waitFor();
  await button("Join", page.locator('[data-slot="accordion-item"]').filter({ hasText: /Login 0/ })).click();
  await choose("Login 0", "Keep");
  await choose("Login 1", "Join");
  await button("Review join").click();
  await button("Review changes").click();
  await dialog.getByRole("combobox", { name: "Original logins" }).click();
  await page.getByRole("option", { name: "Remove duplicates from export" }).click();
  await dialog.getByText("2500 → 2499 items · 1 removed").waitFor();
  await box(/verified the websites/).click();
  await button("Apply join locally").click();
  await button("Duplicates 1").waitFor();
  await button("Compare JSON").click();
  const region = dialog.getByRole("region", { name: "JSON comparison" });
  const rows = region.locator("tbody tr");
  await region.getByRole("heading", { name: "Removed items (1)" }).waitFor();
  await dialog.getByText("Page 1 of 2").waitFor();
  assert.equal(await rows.count(), 200);
  assert.ok(await button("Previous page").isDisabled());
  await button("Reveal all on this page").click();
  await button("Hide all on this page").waitFor();
  await button("Next page").click();
  await dialog.getByText("Page 2 of 2").waitFor();
  assert.ok(await button("Next page").isDisabled());
  assert.equal(await button(/^Hide /, region).count(), 0);
  assert.ok(await rows.count() > 0 && await rows.count() < 200);
  await box("Only changes").click();
  await dialog.getByText(/Page 1 of \d{3}/).waitFor();
  assert.equal(await rows.count(), 200);
  await button("Next page").click();
  await dialog.getByText(/Page 2 of \d{3}/).waitFor();
  assert.equal(await rows.count(), 200);
  await button("Previous page").click();
  assert.ok(await button("Previous page").isDisabled());
  await box("Only changes").click();
  await dialog.getByText("Page 1 of 2").waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await button("Reset changes").click();
  await button("Reset changes", dialog).click();
  await button("All items 2500").waitFor();
  await button("Duplicates 2").waitFor();
  assert.equal(await button("Undo").count(), 0);
});
