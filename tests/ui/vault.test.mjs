import "../../scripts/electronEnvironment.mjs";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { _electron as electron } from "playwright-core";
import { runCryptoInWorker } from "../../electron/cryptoWorker.ts";

async function launch(t) {
  const profile = await mkdtemp(join(tmpdir(), "vault-ui-"));
  let app;
  t.after(async () => {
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
  const box = name => page.getByRole("checkbox", { name });
  const dialog = page.getByRole("dialog");
  const choose = (login, action) => button(action, dialog.getByRole("group", { name: "Action for " + login })).click();
  const expand = () => page.locator('[data-slot="accordion-trigger"]').first().click();
  await button("Try the demo vault").waitFor();
  assert.equal(page.url(), "vault://app/index.html");
  const unlock = async (file, password) => {
    await page.locator("input[type=file]").setInputFiles(file);
    await page.locator("#export-password").fill(password);
    await button("Unlock vault").click();
  };
  return { app, profile, page, button, box, dialog, choose, expand, unlock };
}

test("demo review, masking, protected join, encrypted save, Undo and reopen", async t => {
  const { app, profile, page, button, box, dialog, choose, expand, unlock } = await launch(t);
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
  await search.fill("");
  await expand();
  assert.equal(scans, 1);

  const comparison = page.getByRole("region", { name: "Login comparison" });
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
  await choose("Demo main login", "Keep");
  await choose("Demo same-domain login", "Join");
  await choose("Demo protected login", "Join");
  await button("Review join").click();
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
  await dialog.getByText("Removal candidates · 0").waitFor();
  await button("Back").click();
  await button("Automatic join").click();
  await dialog.getByRole("radio", { name: /Copy TOTP from Demo same-domain login/ }).click();
  await button("Review changes").click();
  const confirm = box(/verified the websites/);
  const apply = button("Apply join locally");
  await confirm.click();
  assert.ok(await apply.isEnabled());
  await box(/Remove Demo same-domain login/).click();
  assert.ok(!await confirm.isChecked());
  assert.ok(await apply.isDisabled());
  await dialog.getByText("Preserved items · 1").waitFor();
  await confirm.click();
  await apply.click();
  await dialog.waitFor({ state: "hidden" });
  await button("All items 4").click();
  await page.getByText(/5 → 4 items · 1 removed/).waitFor();
  await page.getByText("Demo protected login", { exact: true }).waitFor();

  await button("Compare JSON").click();
  const region = dialog.getByRole("region", { name: "JSON comparison" });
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
  await button("Export encrypted JSON").waitFor();
  await button("Cancel").click();
  await button("Close vault").click();
  await button("Discard and close vault").waitFor();
  await button("Cancel").click();

  // Only replace the OS file picker. Exercise the real bridge, worker and filesystem.
  const target = join(profile, "export.json");
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ filePath, canceled: false });
  }, target);
  const password = "Synthetic demo export";
  await button("Export vault").click();
  const inputs = dialog.locator('input[type="password"]');
  await inputs.nth(0).fill(password);
  await inputs.nth(1).fill(password);
  await button("Export encrypted JSON").click();
  await dialog.getByText("Vault exported successfully").waitFor();
  await button("Done").click();
  await page.getByText(/1 removed · Exported/).waitFor();
  await button("Undo").click();
  await button("All items 5").waitFor();
  await page.getByText("Demo same-domain login", { exact: true }).waitFor();
  assert.equal(await button("Compare JSON").count(), 0);
  await button("Duplicates 1").click();
  await page.getByText("4 related logins").waitFor();
  await button("Close vault").click();
  await button("Discard and close vault").click();
  await unlock(target, password);
  await button("All items 4").waitFor();
  await page.getByText("Demo protected login", { exact: true }).waitFor();
  assert.equal(await page.getByText("Demo same-domain login", { exact: true }).count(), 0);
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
  await dialog.getByText("URLs to copy · 2").waitFor();
  await dialog.getByText(/attachments and changes made since the export/).waitFor();
  await button("Done").click();
  await button("Undo").click();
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
  await dialog.getByText("Removal candidates · 0").waitFor();
  await dialog.getByText(/Contains additional data/).waitFor();
  await button("Done").click();
  await expand();
  await button("Join", page.getByRole("region", { name: /^Login 0 / })).click();
  await choose("Login 0", "Keep");
  await choose("Login 1", "Join");
  await button("Review join").click();
  await button("Review changes").click();
  await box(/verified the websites/).click();
  await button("Apply join locally").click();
  await button("Duplicates 1").waitFor();
  await button("Compare JSON").click();
  const region = dialog.getByRole("region", { name: "JSON comparison" });
  const rows = region.locator("tbody tr");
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
