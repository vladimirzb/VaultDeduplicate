import "../../scripts/electronEnvironment.mjs";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import test from "node:test";
import { _electron as electron } from "playwright-core";
import { runCryptoInWorker } from "../../electron/cryptoWorker.ts";

async function checkDestinations(preview, label, ...groups) {
  const destinations = preview.getByRole("group", { name: /^(Archive|Remove from export)$/ });
  const links = preview.locator(".edge-pattern-dotted .marker");
  await preview.locator("svg.mermaid").first().waitFor();
  assert.equal(await destinations.count(), groups.length);
  assert.equal(await links.count(), groups.flat().length);
  for (const [index, names] of groups.entries()) {
    const destination = destinations.nth(index);
    assert.equal(await destination.getAttribute("aria-label"), label);
    assert.deepEqual(await destination.locator("li bdi").allTextContents(), names);
    // Check the login at the other end, including when Mermaid reorders the cards.
    const connected = await destination.evaluate(node => {
      const map = node.closest(".join-map");
      const bounds = node.getBoundingClientRect();
      return Array.from(map.querySelectorAll(".edge-pattern-dotted .marker"), arrow => {
        const tip = arrow.getBoundingClientRect();
        const [target, source] = arrow.closest(".edge").dataset.ast.split(">");
        if (target !== "e:" + node.dataset.node || tip.bottom < bounds.top || tip.top > bounds.bottom ||
          Math.abs(tip.left - bounds.right) > 8) return null;
        return map.querySelector(`.join-source[data-node="${source}"]`).getAttribute("aria-label");
      });
    });
    assert.deepEqual(connected.sort(), [...names].sort());
  }
}

async function checkCopies(preview, ...sources) {
  await preview.locator("svg.mermaid").last().waitFor();
  const arrows = preview.locator(".edge-pattern-solid .marker");
  const links = await arrows.evaluateAll(nodes => nodes.map(node => {
    const kept = node.closest(".join-map").querySelector(".join-kept").getBoundingClientRect();
    const tip = node.getBoundingClientRect();
    if (tip.bottom < kept.top || tip.top > kept.bottom || Math.abs(tip.right - kept.left) > 8) return null;
    return node.closest(".edge").dataset.ast;
  }));
  assert.deepEqual(links.sort(), sources.map(index => `e:s${index}>kept`));
}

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
  const preview = dialog.getByRole("region", { name: "Join preview" });
  const sourceCard = name => preview.getByRole("group", { name, exact: true });
  const choose = (login, action) => dialog.getByRole("radio", { name: `${action} ${login}`, exact: true }).click();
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
  return { app, page, button, box, option, dialog, preview, sourceCard, choose, expand, unlock, save };
}

async function unlockSynthetic(unlock, items) {
  const password = "Synthetic audit regression test";
  const file = await runCryptoInWorker({ mode: "encrypt", json: JSON.stringify({ items }), password });
  assert.ok(file.ok);
  await unlock({ name: "test.json", mimeType: "application/json", buffer: Buffer.from(file.value) }, password);
}

test("All items joins selected logins across searches without scanning and shows archive status through Undo", async t => {
  const { page, button, box, dialog, choose, preview, unlock } = await launch(t);
  const revisionDate = "2026-01-01T00:00:00Z";
  const login = (name, site, username = "sample") => ({
    id: crypto.randomUUID(), type: 1, name, revisionDate,
    login: { username, password: "synthetic", uris: [{ uri: "https://" + site, match: 0 }] },
  });
  const scans = [];
  page.on("worker", worker => { if (worker.url().includes("duplicateWorker")) scans.push(worker); });
  await unlockSynthetic(unlock, [
    login("Main", "example.com"),
    { ...login("Old", "old.example.com"), archivedDate: revisionDate },
    { ...login("Deleted", "deleted.example.com"), deletedDate: revisionDate },
    { type: 2, name: "Note" },
    login("Alias", "demo.net"),
    login("Work", "example.org", "colleague"),
  ]);
  const row = name => page.getByRole("row").filter({ has: button(name) });
  const status = (name, state) => row(name).getByRole("cell", { name: state, exact: true }).waitFor();
  await status("Main", "Active");
  await status("Old", "Archived");
  await status("Deleted", "In trash");
  await status("Note", "Active");
  assert.equal(await box(/^Select .* for join$/).count(), 3);
  const join = button("Join selected");
  assert.ok(await join.isDisabled());
  await box("Select Main for join").press("Space");
  assert.ok(await join.isDisabled());
  await box("Select Work for join").click();
  await join.click();
  await dialog.getByText("sample", { exact: true }).waitFor();
  await dialog.getByText("colleague", { exact: true }).waitFor();
  await choose("Main", "Keep");
  await dialog.getByText(/Different username/).waitFor();
  await button("Cancel").click();
  await page.getByText("2 selected").waitFor();
  await button("Clear selection").click();
  assert.ok(await join.isDisabled());

  const search = page.getByLabel("Search vault");
  await search.fill("Main");
  await box("Select Main for join").click();
  await search.fill("Alias");
  await box("Select Alias for join").click();
  await page.getByText("2 selected").waitFor();
  await join.press("Enter");
  await dialog.getByText("2 joining · 0 ignored").waitFor();
  assert.ok(await button("Review join").isDisabled());
  await choose("Main", "Keep");
  await button("Review join").click();
  const comparison = dialog.getByRole("table", { name: "Compare logins" });
  await comparison.getByRole("rowheader", { name: "Username" }).waitFor();
  const destination = box(/checked this destination.*demo\.net/);
  assert.equal(await destination.getAttribute("aria-checked"), "false");
  await destination.click();
  await button("Review changes").click();
  await checkDestinations(preview, "Archive", ["Alias"]);
  await button("Join and archive 1 login").click();
  await status("Alias", "Archived");
  assert.equal(await row("Alias").getByRole("checkbox").count(), 0);
  assert.ok(await join.isDisabled());
  await button("Clear search").click();
  await button("Archived 2").waitFor();
  await box("Select Work for join").click();
  await button("Undo").click();
  await status("Alias", "Active");
  await status("Old", "Archived");
  assert.equal(await page.getByRole("checkbox", { checked: true }).count(), 0);
  assert.equal(scans.length, 0);
  await button("Duplicates").click();
  await button("Duplicates 0").waitFor();
});

test("identical logins keep their import positions and canceling a save keeps the window close guard", async t => {
  const { app, page, button, box, dialog, choose, expand, unlock } = await launch(t);
  const duplicate = {
    name: "Same", type: 1, revisionDate: "2026-01-01T00:00:00Z",
    login: { username: "sample", password: "synthetic", uris: [{ uri: "https://example.com", match: 0 }] },
  };
  await unlockSynthetic(unlock, [duplicate, duplicate]);
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await expand();
  await button("Join").click();
  await choose("Same · Item 2", "Keep");
  await choose("Same · Item 1", "Join");
  await button("Review join").click();
  await button("Review changes").click();
  await dialog.getByRole("combobox", { name: "Original logins" }).click();
  await page.getByRole("option", { name: "Remove duplicates from export" }).click();
  await button("Review removal").click();
  await button("Join and remove 1 login").click();
  await button("Compare JSON").click();
  await dialog.getByText(/Removed items \(1\)/).waitFor();
  await dialog.getByText(/Same · Item 1/).waitFor();
  await box("Only changes").click();
  const names = dialog.locator("tbody td:first-child").filter({ hasText: /"name": "Same"/ });
  assert.equal(await names.count(), 2);
  assert.equal(await names.getByText("-", { exact: true }).count(), 1);
  await names.first().getByText("-", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await app.evaluate(({ dialog }) => { dialog.showSaveDialog = async () => ({ canceled: true }); });
  await button("Export vault").click();
  const inputs = dialog.locator('input[type="password"]');
  await inputs.nth(0).fill("Cancel synthetic save");
  await inputs.nth(1).fill("Cancel synthetic save");
  await button("Export encrypted JSON").click();
  await button("Export encrypted JSON").waitFor();
  assert.ok(!(await inputs.nth(0).inputValue()) && !(await inputs.nth(1).inputValue()));
  await button("Cancel").click();
  await dialog.waitFor({ state: "hidden" });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await button("Keep open").click();
  await button("Compare JSON").waitFor();
  await button("Undo").click();
  await button("All items 2").waitFor();
});

test("join masks URL credentials, gates manual copying and shows password equality separately from access", async t => {
  const { page, button, dialog, choose, expand, unlock } = await launch(t);
  const items = ["Main", "Restricted", "Phone"].map(name => ({
    name, id: crypto.randomUUID(), type: 1, revisionDate: "2026-01-01T00:00:00Z", reprompt: 0,
    login: { username: "sample", password: "synthetic", uris: [{ uri: "https://example.com", match: 0 }] },
  }));
  const secret = crypto.randomUUID();
  items[1].reprompt = 1;
  items[1].login.uris.push({ uri: "https://work.example.com", match: 0 },
    { uri: `https://user:${secret}@secure.example.com/path`, match: 0 },
    { uri: `https://example.com/?continue=//user:${secret}@redirect.example.com/path`, match: 0 });
  items[2].login.totp = "synthetic-totp";
  await unlockSynthetic(unlock, items);
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await expand();
  await button("Join").click();
  await dialog.locator('[data-slot="accordion-trigger"]').first().click();
  const eye = button(/^Reveal URL credentials for .*secure\.example/, dialog);
  const redirectEye = button(/^Reveal URL credentials for .*redirect\.example/, dialog);
  await eye.waitFor();
  await redirectEye.waitFor();
  assert.ok(!(await dialog.innerHTML()).includes(secret));
  await choose("Main", "Keep");
  await choose("Restricted", "Join");
  await choose("Phone", "Join");
  await button("Review join").click();
  await button("Review Phone", dialog).click();
  await dialog.getByRole("combobox", { name: "TOTP for Phone" }).click();
  await page.getByRole("option", { name: "Use as active TOTP" }).click();
  await button("Review Restricted", dialog).click();
  const table = dialog.getByRole("table", { name: "Compare logins" });
  await table.getByText("From Phone").waitFor();
  await table.locator(".join-password").getByText("Matches", { exact: true }).waitFor();
  await dialog.getByText(/Different password reprompt settings/).first().waitFor();
  assert.ok(!await table.getByRole("checkbox", { name: /checked this destination.*work\.example/ }).isChecked());
  assert.ok(!(await dialog.innerHTML()).includes(secret));
  await eye.click();
  assert.ok((await table.innerText()).includes(secret));
  await page.keyboard.press("Escape");
  await eye.waitFor();
  assert.ok(!(await dialog.innerHTML()).includes(secret));
  await button("Manual join").click();
  for (const target of ["secure.example.com", "work.example.com", "redirect.example.com"]) {
    await dialog.getByRole("checkbox", { name: new RegExp(target) }).click();
  }
  await button("Review changes").click();
  const copy = button(/^Copy https:.*secure\.example/);
  const redirectCopy = button(/^Copy https:.*redirect\.example/);
  const all = button("Copy all URLs");
  assert.ok(await copy.isDisabled() && await redirectCopy.isDisabled() && await all.isDisabled());
  assert.ok(!(await dialog.innerHTML()).includes(secret));
  await eye.click();
  assert.ok(await copy.isEnabled() && await redirectCopy.isDisabled() && await all.isDisabled());
  await redirectEye.click();
  assert.ok(await redirectCopy.isEnabled() && await all.isEnabled());
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await eye.waitFor();
  assert.ok(await copy.isDisabled() && await redirectCopy.isDisabled() && await all.isDisabled());
  assert.ok(!(await dialog.innerHTML()).includes(secret));
  await page.keyboard.press("Escape");
});

test("editing a detected group changes the comparison and join, never the vault", async t => {
  const { page, button, box, dialog, choose, expand, unlock } = await launch(t);
  const revisionDate = "2026-01-01T00:00:00Z";
  const login = (name, site, username = "sample") => ({
    id: crypto.randomUUID(), type: 1, name, revisionDate,
    login: { username, password: "synthetic", uris: [{ uri: "https://" + site, match: 0 }] },
  });
  const missed = login("Missed", "user:secret@other.net", "work");
  missed.login.totp = "synthetic-key";
  missed.login.password = "other-password";
  await unlockSynthetic(unlock, [
    login("False match", "example.com"), login("Main", "app.example.com"), missed,
    { ...login("Old", "old.example.com"), archivedDate: revisionDate },
    { ...login("Deleted", "deleted.example.com"), deletedDate: revisionDate },
    { type: 2, name: "Note" },
  ]);
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await expand();
  await button("Reveal all").click();
  await button("Edit group").press("Enter");
  await dialog.getByRole("heading", { name: "Edit group" }).waitFor();
  assert.equal(await dialog.getByRole("checkbox").count(), 3);
  assert.equal(await dialog.getByRole("checkbox", { checked: true }).count(), 2);
  assert.doesNotMatch(await dialog.innerText(), /secret|synthetic|other-password/);
  assert.ok(await button("Save group").isDisabled());
  await box("Include False match").press("Space");
  await button("Hide group").waitFor();
  await page.keyboard.press("Escape");
  await button("Reveal all").waitFor();
  await button("Edit group").click();
  assert.ok(await box("Include False match").isChecked());
  await box("Include False match").click();
  await dialog.getByLabel("Search active logins").fill("other.net");
  await box("Include Missed").click();
  await button("Save group").click();
  await button(/Main.*2 logins.*1 protected.*No shared username.*Edited group/).waitFor();
  await page.getByText("Passwords differ").waitFor();
  await box("Only differences").click();
  await page.getByRole("columnheader", { name: "Username differs" }).waitFor();
  await page.getByRole("cell", { name: "work", exact: true }).waitFor();
  assert.equal(await page.getByRole("rowheader", { name: /False match/ }).count(), 0);
  await button("Join").click();
  await choose("Main", "Keep");
  await dialog.getByText(/Different username/).waitFor();
  assert.ok(await dialog.getByRole("radio", { name: "Join Missed" }).isChecked());
  assert.equal(await dialog.getByRole("radio", { name: /False match/ }).count(), 0);
  await button("Review join").click();
  await dialog.getByText(/Transfer blocked/).waitFor();
  await page.keyboard.press("Escape");
  await button("All items 6").click();
  await button("False match").waitFor();
  assert.equal(await button("Undo").count(), 0);
  await button("Duplicates 1").click();
  await button("Edit group").click();
  await box("Include Missed").click();
  await button("Hide group").click();
  await button("Duplicates 0").waitFor();
  await page.getByText("All detected groups are hidden.").waitFor();
  await button("Restore detected groups").click();
  await button("Duplicates 1").waitFor();
  await button(/False match.*2 logins.*Same domain/).waitFor();
  assert.equal(await button("Compare JSON").count(), 0);
});

test("detection modes rebuild groups, explain matches and confirm before discarding edits", async t => {
  const { page, button, option, box, expand } = await launch(t);
  await button("Try the demo vault").click();
  await button("Unlock vault").click();
  await button("Duplicates").click();
  const mode = page.getByRole("combobox", { name: "Detection mode" });
  await button(/Demo main login.*3 logins.*Same domain/).waitFor();
  assert.match(await mode.innerText(), /Balanced/);
  await mode.press("Enter");
  await option(/^Strict/).click();
  await button("Duplicates 0").waitFor();
  assert.equal(await button(/Demo main login/).count(), 0);
  await mode.click();
  await option(/^Broad/).click();
  await button(/Demo main login.*4 logins.*Similar domains/).waitFor();
  await expand();
  await button("Why grouped?").press("Enter");
  const links = page.getByRole("listitem").filter({ hasText: "Demo main login" });
  await links.filter({ hasText: "Demo same-domain login" }).filter({ hasText: "example.com" }).waitFor();
  await links.filter({ hasText: "Demo similar-domain login" }).filter({ hasText: "example" }).waitFor();
  await button("Edit group").click();
  await box("Include Demo protected login").click();
  await button("Save group").click();
  const edited = button(/Demo main login.*3 logins.*1 protected.*Edited group/);
  await edited.waitFor();
  await mode.click();
  await option(/^Balanced/).click();
  const confirm = page.getByRole("dialog", { name: "Switch detection mode?" });
  await button("Cancel", confirm).click();
  await edited.waitFor();
  assert.match(await mode.innerText(), /Broad/);
  await mode.click();
  await option(/^Balanced/).click();
  await button("Switch mode", confirm).click();
  await button(/Demo main login.*3 logins.*2 protected.*Same domain/).waitFor();
  assert.equal(await button("Restore detected groups").count(), 0);
  assert.equal(await button("Compare JSON").count(), 0);
});

test("duplicate groups are paged after filtering and distinguish indirect domain matches", async t => {
  const { page, button, dialog, box, unlock } = await launch(t);
  const items = Array.from({ length: 402 }, (_, i) => ({
    type: 1, name: "Pair " + String(Math.floor(i / 2)).padStart(3, "0"),
    login: { username: "user" + Math.floor(i / 2), uris: [{ uri: "https://example.com" }] },
  }));
  items[1].login.uris.push({ uri: "https://demo.net" });
  items.push({ name: "Bridge", type: 1, login: { username: "user0", uris: [{ uri: "https://demo.net" }] } });
  await unlockSynthetic(unlock, items);
  await button("Duplicates").click();
  await button("Duplicates 201").waitFor();
  const nav = page.getByRole("navigation", { name: "Duplicate group pages" });
  const groups = page.locator('[data-slot="accordion-trigger"]');
  await nav.getByText("Page 1 of 2").waitFor();
  assert.equal(await groups.count(), 200);
  await groups.first().getByText(/Connected by domain matches/).waitFor();
  await groups.first().click();
  await button("Why grouped?").click();
  const bridge = page.getByRole("listitem").filter({ hasText: "Bridge" });
  await bridge.filter({ hasText: "Pair 000 · Item 2" }).filter({ hasText: "demo.net" }).waitFor();
  assert.equal(await bridge.filter({ hasText: "Pair 000 · Item 1" }).count(), 0);
  await button("Edit group").click();
  const loginPages = dialog.getByRole("navigation", { name: "Active login pages" });
  await button("Next", loginPages).click();
  await box("Include Pair 150 · Item 301").click();
  await button("Previous", loginPages).click();
  await dialog.getByText("4 selected").waitFor();
  await button("Save group").click();
  await groups.first().getByText("4 logins").waitFor();
  await button("Next", nav).click();
  await nav.getByText("Page 2 of 2").waitFor();
  assert.equal(await groups.count(), 1);
  await page.getByLabel("Search duplicates").fill("Bridge");
  await nav.waitFor({ state: "hidden" });
  await groups.first().getByText(/Edited group/).waitFor();
  await button("Restore detected groups").click();
  await groups.first().getByText(/Connected by domain matches/).waitFor();
  await button("Clear search").click();
  await nav.getByText("Page 1 of 2").waitFor();
});

test("demo review, protected archive, masked comparison, encrypted save, Undo and reopen", async t => {
  const { page, button, box, option, dialog, preview, sourceCard, choose, expand, unlock, save } = await launch(t);
  let scans = 0;
  page.on("worker", worker => {
    if (worker.url().includes("duplicateWorker")) scans++;
  });
  await button("Try the demo vault").click();
  assert.equal(await page.locator("#export-password").getAttribute("type"), "password");
  await button("Unlock vault").click();
  await button("All items 5").waitFor();
  await page.getByRole("cell", { name: "Demo main login", exact: true }).waitFor();
  await button("View JSON").press("Enter");
  const vaultJson = dialog.getByRole("region", { name: "Vault JSON" });
  await vaultJson.getByText(/"name": "Demo main login"/).waitFor();
  assert.equal(await box("Only changes").count(), 0);
  // A second Enter after opening the dialog must not reveal the vault.
  await page.keyboard.press("Enter");
  const passwords = vaultJson.getByText(/"password": "••••••••"/);
  assert.equal(await passwords.count(), 4);
  await passwords.first().click();
  await button(/^Hide vault value/, vaultJson).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await passwords.count(), 4);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  const vaultSearch = page.getByLabel("Search vault");
  await vaultSearch.fill("same-domain");
  await page.getByText("1 of 5 items").waitFor();
  const sameDomain = button("Demo same-domain login");
  await sameDomain.press("Enter");
  await page.getByRole("dialog", { name: "Demo same-domain login" }).waitFor();
  await dialog.getByText("account.example.com · Base domain").waitFor();
  await button(/^Reveal password for /, dialog).click();
  await button(/^Reveal notes for /, dialog).click();
  assert.equal(await button(/^Hide (password|notes) for /, dialog).count(), 2);
  await page.keyboard.press("Escape");
  await button(/^Reveal password for /, dialog).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("table").locator("button:focus").waitFor();
  assert.equal(await vaultSearch.inputValue(), "same-domain");
  await button("Archived 0").press("Enter");
  await page.getByRole("heading", { name: "No archived items" }).waitFor();
  await button("Progress").click();
  await page.getByText(/No joins yet/).waitFor();
  assert.equal(scans, 0);
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await button("All items 5").click();
  assert.equal(await vaultSearch.inputValue(), "same-domain");
  await button("Clear search").click();
  await button("Duplicates 1").click();
  assert.equal(scans, 1);
  const mode = page.getByRole("combobox", { name: "Detection mode" });
  await mode.click();
  await option(/^Broad/).click();
  await button(/Demo main login.*4 logins/).waitFor();
  const search = page.getByLabel("Search duplicates");
  await search.fill("no-match-here");
  await page.getByText("No matching duplicate groups.").waitFor();
  assert.ok(await button("Duplicates 1").isVisible());
  await search.fill("protected");
  await page.getByText("1 of 1 group · 4 logins · 2 protected").waitFor();
  await search.fill("");
  await expand();
  assert.equal(scans, 2);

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
  await page.getByRole("dialog", { name: "Choose logins to join" }).waitFor();
  assert.equal(await dialog.getByRole("radio", { name: /^Ignore /, checked: true }).count(), 4);
  const similar = dialog.getByRole("radio", { name: "Join Demo similar-domain login", exact: true });
  await similar.press("Space");
  assert.ok(await similar.isChecked());
  assert.ok(await button("Review join").isDisabled());
  await similar.press("ArrowLeft");
  assert.ok(await dialog.getByRole("radio", { name: "Keep Demo similar-domain login" }).isChecked());
  assert.ok(await button("Review join").isDisabled());
  await choose("Demo similar-domain login", "Join");
  assert.equal(await dialog.getByRole("radio", { name: /^Keep /, checked: true }).count(), 0);
  await choose("Demo protected login", "Keep");
  await dialog.getByRole("region", { name: "Demo protected login" }).getByText(/Another login is newer/).waitFor();
  assert.ok(await button("Review join").isEnabled());
  await choose("Demo main login", "Keep");
  assert.equal(await dialog.getByText(/Another login is newer/).count(), 0);
  assert.ok(await dialog.getByRole("radio", { name: "Ignore Demo protected login", exact: true }).isChecked());
  assert.ok(await similar.isChecked());
  await button("Review join").click();
  await dialog.getByRole("status").getByText("0 URLs to add. 2 skipped.").waitFor();
  assert.equal(await dialog.getByText("Skipped", { exact: true }).count(), 2);
  assert.equal(await box(/checked this destination/).count(), 2);
  assert.equal(await dialog.getByText(/Expands where this login can autofill/).count(), 0);
  await button("Back").click();
  await choose("Demo similar-domain login", "Ignore");
  assert.ok(await button("Review join").isDisabled());
  await choose("Demo same-domain login", "Join");
  await choose("Demo protected login", "Join");
  await dialog.getByText(/https:\/\/account\.example\.com/).waitFor();
  assert.equal(await dialog.getByRole("checkbox").count(), 0);
  await dialog.getByText("TOTP · Passkey").waitFor();
  const fieldInfo = button(/Which fields won’t transfer from Demo protected login/);
  await fieldInfo.hover();
  await page.getByRole("tooltip").getByText("item.syntheticMetadata").waitFor();
  await button("Review join").click();
  await page.getByRole("dialog", { name: "Verify access" }).waitFor();
  const entries = dialog.getByRole("table", { name: "Compare logins" });
  const firstUrl = entries.getByRole("checkbox", { name: /checked this destination.*account\.example\.com/ });
  const protectedUrl = entries.getByRole("checkbox", { name: /checked this destination.*secure\.example\.com/ });
  assert.ok(!await firstUrl.isChecked());
  assert.equal(await protectedUrl.count(), 0);
  assert.equal(await button(/^URLs for autofill/, dialog).count(), 0);
  assert.equal(await dialog.getByText(/Contains TOTP|These sources use TOTP/).count(), 0);
  assert.equal(await dialog.getByText(/Local copy only/).count(), 0);
  assert.equal(await button("Automatic join").getAttribute("aria-pressed"), "true");
  await button("Manual join").click();
  const destinations = box(/checked this destination/);
  await destinations.first().waitFor();
  assert.equal(await destinations.count(), 2);
  await dialog.getByText("https://account.example.com", { exact: true }).click();
  assert.ok(await box(/checked this destination.*account\.example\.com/).isChecked());
  await button("Review changes").click();
  await dialog.getByText(/URL requires verification/).waitFor();
  await button("Back").click();
  await box(/checked this destination.*secure\.example\.com/).click();
  await button("Review changes").click();
  await button("Copy all URLs").waitFor();
  assert.equal(await preview.count(), 0);
  await dialog.getByText("Keep both logins active").waitFor();
  assert.equal(await dialog.getByText(/Archive candidates/).count(), 0);
  await button("Back").click();
  await button("Automatic join").click();
  assert.ok(await firstUrl.isChecked());
  const reviewSame = button("Review Demo same-domain login", dialog);
  const reviewProtected = button("Review Demo protected login", dialog);
  const active = dialog.getByRole("combobox", { name: "TOTP for Demo same-domain login" });
  const backup = dialog.getByRole("combobox", { name: "TOTP for Demo protected login" });
  const backupLabel = /Copy backup to Demo main login\s*\(Hidden custom field\)/;
  await reviewSame.click();
  assert.equal(await active.innerText(), "Leave unchanged");
  const skippedTotp = entries.getByRole("note").filter({ hasText: "TOTP won’t be copied" });
  await skippedTotp.waitFor();
  assert.equal(await backup.count(), 0);
  await active.press("Enter");
  await page.locator('[role="option"]:focus').waitFor();
  assert.ok(await option(backupLabel).isDisabled());
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.getByRole("listbox").waitFor({ state: "hidden" });
  assert.equal(await active.innerText(), "Use as active TOTP");
  assert.equal(await skippedTotp.count(), 0);
  await entries.getByText("→ Key 1", { exact: true }).waitFor();
  await entries.getByText("From Demo same-domain login", { exact: true }).waitFor();
  await reviewProtected.press("Enter");
  await skippedTotp.waitFor();
  await entries.getByText("From Demo same-domain login", { exact: true }).waitFor();
  assert.equal(await reviewProtected.getAttribute("aria-pressed"), "true");
  assert.equal(await firstUrl.count(), 0);
  assert.ok(await protectedUrl.isChecked());
  assert.equal(await active.count(), 0);
  await button("Reveal password for Demo protected login", entries).click();
  await button("Hide password for Demo protected login", entries).waitFor();
  await page.keyboard.press("Escape");
  await button("Reveal password for Demo protected login", entries).waitFor();
  await backup.click();
  assert.ok(await option(/Use as active TOTP/).isDisabled());
  await option(backupLabel).click();
  assert.match(await backup.innerText(), backupLabel);
  assert.equal(await skippedTotp.count(), 0);
  await dialog.getByText(/1 hidden field to add/).waitFor();
  await reviewSame.click();
  await active.click();
  await option("Leave unchanged").click();
  assert.equal(await entries.getByText("From Demo same-domain login").count(), 0);
  await reviewProtected.click();
  assert.equal(await backup.innerText(), "Leave unchanged");
  await skippedTotp.waitFor();
  assert.equal(await dialog.getByText(/hidden field to add/).count(), 0);
  await reviewSame.click();
  await active.click();
  await option("Use as active TOTP").click();
  await reviewProtected.click();
  await backup.click();
  await option(backupLabel).click();
  const passkeyAction = dialog.getByRole("combobox", { name: "Passkey for Demo protected login" });
  await passkeyAction.click();
  await option("Copy for sign-in").click();
  await entries.getByText("From Demo protected login", { exact: true }).waitFor();
  await reviewSame.click();
  await entries.getByText("From Demo protected login", { exact: true }).waitFor();
  await reviewProtected.click();
  await button("Review changes").click();
  const protectedCard = sourceCard("Demo protected login");
  const keyCard = sourceCard("Demo same-domain login");
  await protectedCard.getByText("Passkey 1 active").waitFor();
  await protectedCard.getByText("Stays active").waitFor();
  await protectedCard.getByText(/Extra fields won’t transfer/).waitFor();
  assert.equal(await button("Archive Demo protected login").count(), 0);
  await button("Back").click();
  await passkeyAction.click();
  await option(backupLabel).click();
  assert.match(await passkeyAction.innerText(), backupLabel);
  await entries.getByText("No sign-in passkey", { exact: true }).waitFor();
  await entries.getByText("1 new hidden backup from Demo protected login").waitFor();
  await dialog.getByText(/2 hidden fields to add/).waitFor();
  const backupNotice = dialog.getByText(/autofilled into matching website fields/);
  assert.equal(await backupNotice.count(), 0);
  await button("Review changes").click();
  await dialog.getByText("Local copy only · Undo available").waitFor();
  assert.equal(await backupNotice.count(), 0);
  assert.equal(await dialog.getByRole("checkbox").count(), 0);
  const action = dialog.getByRole("combobox", { name: "Original logins" });
  const archive = button("Archive Demo same-domain login", keyCard);
  const removal = button("Remove Demo same-domain login", keyCard);
  const keep = button("Keep Demo same-domain login active", keyCard);
  assert.equal(await action.innerText(), "Archive duplicates");
  await dialog.getByText(/Archived logins keep their keys/).waitFor();
  await preview.getByText("Demo main login", { exact: true }).waitFor();
  await keyCard.getByText("Active TOTP").waitFor();
  await protectedCard.getByText(/TOTP backup/).waitFor();
  await protectedCard.getByText("Passkey 1 backup").waitFor();
  await checkDestinations(preview);
  await checkCopies(preview, 0, 1);
  // Both the first archive and the last withdrawal used to move the controls
  // and briefly replace the diagram with the stacked fallback.
  const stableToggle = await keyCard.evaluate(async card => {
    const map = card.closest(".join-map");
    const buttons = [...card.querySelectorAll("button[aria-pressed]")];
    const initial = buttons.map(button => button.getBoundingClientRect());
    for (const button of [buttons[1], buttons[0]]) {
      button.click();
      for (let i = 0; i < 3; i++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        if (!map.querySelector("svg.mermaid") || !buttons.every((control, j) => {
          const box = control.getBoundingClientRect();
          return Math.abs(box.left - initial[j].left) < 1 && Math.abs(box.right - initial[j].right) < 1;
        })) return false;
      }
    }
    return true;
  });
  assert.ok(stableToggle, "The diagram must stay visible and approval buttons must stay in place");
  const urls = button("2 URLs", dialog);
  await urls.click();
  await dialog.getByText("https://secure.example.com").waitFor();
  await urls.click();
  assert.equal(await archive.getAttribute("aria-pressed"), "false");
  assert.equal(await keep.getAttribute("aria-pressed"), "true");
  assert.equal(await button("Archive Demo protected login").count(), 0);
  await dialog.getByText("5 → 5 items · 0 removed").waitFor();
  await button("Checks", dialog).click();
  await dialog.getByText("Usernames, passwords and access settings match in the export.").waitFor();
  await dialog.getByText("Demo protected login · 1 passkey + 1 TOTP key → 2 new hidden fields").waitFor();
  await button("Checks", dialog).click();
  const details = button("Details and 1 ignored login");
  assert.equal(await details.getAttribute("aria-expanded"), "false");
  await details.click();
  await dialog.getByText(/Demo protected login → TOTP backup/).waitFor();
  await dialog.getByText(/Demo protected login → Passkey backup/).waitFor();
  await dialog.getByText("Ignored · Demo similar-domain login").waitFor();
  await details.click();
  assert.ok(await button("Apply local join").isEnabled());
  await archive.press("Enter");
  assert.ok(await archive.evaluate(button => document.activeElement === button));
  assert.equal(await archive.getAttribute("aria-pressed"), "true");
  assert.equal(await keep.getAttribute("aria-pressed"), "false");
  await button("Join and archive 1 login").waitFor();
  await checkDestinations(preview, "Archive", ["Demo same-domain login"]);
  await action.click();
  await option("Remove duplicates from export").click();
  assert.equal(await removal.getAttribute("aria-pressed"), "false");
  assert.equal(await keep.getAttribute("aria-pressed"), "true");
  assert.equal(await button("Remove Demo protected login").count(), 0);
  assert.equal(await button("Review removal").count(), 0);
  await checkDestinations(preview);
  await keyCard.getByText(/Removal deletes this login’s copy of the TOTP key/).waitFor();
  await removal.press("Space");
  assert.ok(await removal.evaluate(button => document.activeElement === button));
  assert.equal(await removal.getAttribute("aria-pressed"), "true");
  await protectedCard.getByText("Stays active").waitFor();
  await keyCard.getByText("Active TOTP").waitFor();
  await checkDestinations(preview, "Remove from export", ["Demo same-domain login"]);
  await keyCard.locator('.lucide-shield-check[aria-hidden="true"]').first().waitFor();
  await dialog.getByText("5 → 4 items · 1 removed").waitFor();
  await button("Review removal").click();
  const confirm = page.getByRole("dialog", { name: "Remove 1 login from the export?" });
  await confirm.getByText("Demo same-domain login", { exact: true }).waitFor();
  await confirm.getByText(/copy of the TOTP key will be removed/).waitFor();
  assert.equal(await confirm.getByText("Demo protected login").count(), 0);
  await button("Join and remove 1 login", confirm).waitFor();
  await button("Cancel", confirm).click();
  await confirm.waitFor({ state: "hidden" });
  await keep.click();
  await checkDestinations(preview);
  await keyCard.getByText("Active TOTP").waitFor();
  assert.equal(await button("Join and remove 1 login").count(), 0);
  assert.equal(await button("Review removal").count(), 0);
  await button("Back").click();
  assert.match(await backup.innerText(), backupLabel);
  assert.match(await passkeyAction.innerText(), backupLabel);
  await button("Review changes").click();
  assert.equal(await action.innerText(), "Archive duplicates");
  assert.equal(await archive.getAttribute("aria-pressed"), "false");
  await archive.click();
  await protectedCard.getByText("Stays active").waitFor();
  const summary = "5 → 4 active · 1 archived · 5 total · 0 removed";
  await dialog.getByText(summary).waitFor();
  await archive.focus();
  await page.keyboard.press("Tab");
  await page.getByRole("tooltip").getByText("Missing from the kept login").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("tooltip").waitFor({ state: "hidden" });
  await button("Join and archive 1 login").click();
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
  const archivedRow = page.getByRole("row").filter({ has: button("Demo same-domain login") })
    .getByRole("cell", { name: "Archived", exact: true });
  await archivedRow.waitFor();
  assert.equal(await page.getByText("Archived", { exact: true }).count(), 1);
  const protectedName = page.getByRole("cell", { name: "Demo protected login TOTP · Passkey", exact: true });
  await protectedName.waitFor();
  assert.equal(await protectedName.locator('.lucide-shield-check[aria-hidden="true"]').count(), 1);
  assert.equal(await protectedName.locator('.lucide-key-round[aria-hidden="true"]').count(), 1);

  await button("View JSON").click();
  await vaultJson.getByText(/"archivedDate": "••••••••"/).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await button("Compare JSON").click();
  const region = dialog.getByRole("region", { name: "JSON comparison" });
  await region.locator("p").filter({ hasText: "Demo same-domain login" }).getByText("Archived", { exact: true }).waitFor();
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
  await button("Archived 1").click();
  await page.getByRole("cell", { name: "Demo same-domain login TOTP", exact: true }).waitFor();
  assert.equal(await page.getByRole("table").locator("tbody tr").count(), 1);
  assert.equal(await page.locator("time").getAttribute("datetime"), archived.archivedDate);
  await sameDomain.click();
  assert.equal(await dialog.locator("time").getAttribute("datetime"), archived.archivedDate);
  assert.ok(!(await dialog.textContent()).includes(archived.login.totp));
  await button("Reveal all", dialog).click();
  const revealed = await dialog.textContent();
  assert.ok(revealed.includes(archived.login.password) && revealed.includes(archived.login.totp));
  await button("Reveal JSON", dialog).click();
  const archiveJson = dialog.getByRole("region", { name: "Item JSON" });
  assert.ok(isDeepStrictEqual(JSON.parse(await archiveJson.textContent()), archived));
  await page.keyboard.press("Escape");
  await archiveJson.waitFor({ state: "hidden" });
  assert.ok(!(await dialog.textContent()).includes(archived.login.totp));
  await button(/^Reveal password for /, dialog).click();
  await button("Close", dialog).click();
  await sameDomain.click();
  await button(/^Reveal password for /, dialog).waitFor();
  assert.ok(!(await dialog.textContent()).includes(archived.login.password));
  await button("Close", dialog).click();
  await button("Undo").click();
  await page.getByRole("heading", { name: "No archived items" }).waitFor();
  assert.equal(await button("Archived 0").getAttribute("aria-pressed"), "true");
  await button("View JSON").click();
  await vaultJson.waitFor();
  assert.equal(await vaultJson.getByText(/"archivedDate"/).count(), 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await button("All items 5").click();
  await page.getByRole("cell", { name: "Demo same-domain login TOTP", exact: true }).waitFor();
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
  await protectedName.waitFor();
  await archivedRow.waitFor();
  await button("Archived 1").click();
  assert.equal(await page.locator("time").getAttribute("datetime"), archived.archivedDate);
  await button("Progress").click();
  await page.getByText(/No joins yet/).waitFor();
  await button("Duplicates").click();
  await button(/2 logins/).waitFor();
  assert.match(await mode.innerText(), /Balanced/);
  await mode.click();
  await option(/^Broad/).click();
  await button(/3 logins/).waitFor();
});

test("the 120-item demo exercises every detector, protected logins, a local join and Undo", async t => {
  const { page, button, dialog, option, choose, preview } = await launch(t);
  await button("Try the demo vault").click();
  await page.getByRole("radio", { name: "Edge cases · 120 items" }).click();
  await button("Unlock vault").click();
  await button("All items 120").waitFor();
  await button("Archived 3").waitFor();
  assert.equal(await page.getByRole("cell", { name: "In trash", exact: true }).count(), 3);
  assert.equal(await button("Open in Bitwarden").count(), 0);
  await button("Duplicates").click();
  await button("Duplicates 34").waitFor();
  const mode = page.getByRole("combobox", { name: "Detection mode" });
  const search = page.getByLabel("Search duplicates");
  await search.fill("Umbra");
  await button(/Umbra main.*2 logins.*Same domain/).waitFor();
  await mode.click();
  await option(/^Strict/).click();
  await button("Duplicates 31").waitFor();
  await page.getByText("No matching duplicate groups.").waitFor();
  await search.fill("Atlas");
  await button(/Atlas main.*2 logins.*Same hostname/).click();
  await button("Why grouped?").click();
  await page.getByRole("listitem").filter({ hasText: "atlas.example.com" }).waitFor();
  await mode.click();
  await option(/^Broad/).click();
  await button("Duplicates 35").waitFor();
  await search.fill("Umbra");
  await button(/Umbra main.*3 logins.*Similar domains/).waitFor();
  await search.fill("Beacon");
  await button(/Beacon main.*3 logins.*3 protected/).click();
  await page.getByText("Different TOTP keys").waitFor();
  await button("Join").click();
  await choose("Beacon main", "Keep");
  await choose("Beacon phone", "Join");
  await choose("Beacon laptop", "Join");
  await button("Review join").click();
  await button("Review Beacon laptop").click();
  await dialog.getByText(/TOTP won’t be copied/).waitFor();
  await button("Review changes").click();
  await preview.locator("svg.mermaid").first().waitFor();
  assert.equal(await preview.getByText("Stays active", { exact: true }).count(), 2);
  assert.ok(await button("Apply local join").isDisabled());
  await button("Back").click();
  await button("Review Beacon phone").click();
  await dialog.getByRole("combobox", { name: "Passkey for Beacon phone" }).click();
  await option("Copy backup to Beacon main").click();
  await button("Review Beacon laptop").click();
  const shared = dialog.getByRole("combobox", { name: "Passkey for Beacon laptop · Passkey 1" });
  await shared.click();
  await option(/Share backup on Beacon main\s*\(Hidden custom field\)/).click();
  assert.match(await shared.innerText(), /Share backup on Beacon main\s*\(Hidden custom field\)/);
  await page.keyboard.press("Escape");
  await search.fill("Indigo");
  await button(/Indigo main.*5 logins/).click();
  await button("Join").click();
  await choose("Indigo main", "Keep");
  await choose("Indigo unnamed", "Join");
  await button("Review join").click();
  const unnamed = dialog.getByRole("checkbox", { name: "Copy custom field 1 from Indigo unnamed" });
  assert.ok(await unnamed.isEnabled() && await unnamed.isChecked());
  await dialog.getByText("Unnamed field 1 · Text").waitFor();
  await unnamed.click();
  await dialog.getByText(/1 custom field skipped/).first().waitFor();
  await unnamed.click();
  await button("Review changes").click();
  await preview.getByText("1 custom field", { exact: true }).waitFor();
  await button("Archive Indigo unnamed").click();
  await checkDestinations(preview, "Archive", ["Indigo unnamed"]);
  await button("Join and archive 1 login").click();
  await button("Archived 4").waitFor();
  await button("Undo").click();
  await button("Archived 3").waitFor();
  await search.fill("Atlas");
  await button(/Atlas main.*2 logins/).click();
  await button("Join").click();
  await choose("Atlas main", "Keep");
  await choose("Atlas spare", "Join");
  await button("Review join").click();
  await button("Review changes").click();
  await checkDestinations(preview, "Archive", ["Atlas spare"]);
  await button("Join and archive 1 login").click();
  await button("Archived 4").waitFor();
  await button("Duplicates 34").waitFor();
  await button("Undo").click();
  await button("Archived 3").waitFor();
  await button("Duplicates 35").waitFor();
  assert.match(await mode.innerText(), /Broad/);
  assert.equal(await button("Compare JSON").count(), 0);
});

test("multiple passkeys demo keeps hidden field counts separate from per-login archive approvals", async t => {
  const { page, button, box, option, dialog, preview, sourceCard, choose, expand } = await launch(t);
  await button("Try the demo vault").click();
  assert.ok(await page.getByRole("radio", { name: "Everyday duplicates" }).isChecked());
  await page.getByRole("radio", { name: "Multiple passkeys" }).click();
  await page.getByRole("radio", { name: "Multiple passkeys", checked: true }).waitFor();
  await button("Unlock vault").click();
  await button("All items 4").waitFor();
  await page.getByRole("cell", { name: "Work laptop 2 passkeys", exact: true }).waitFor();
  const tabletName = page.getByRole("cell", { name: "Travel tablet Passkey 2 custom fields", exact: true });
  await tabletName.waitFor();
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
  const entries = dialog.getByRole("table", { name: "Compare logins" });
  await entries.getByText("Kept for sign-in").waitFor();
  await entries.getByText("No passkeys copied from Work laptop").waitFor();
  await entries.getByText("Work laptop stays active").waitFor();
  const firstField = box("Copy custom field 1 from Travel tablet");
  const secondField = box("Copy custom field 2 from Travel tablet");
  const reviewTablet = button("Review Travel tablet", dialog);
  await reviewTablet.press("Enter");
  assert.equal(await reviewTablet.getAttribute("aria-pressed"), "true");
  async function resizeDialog(width) {
    await page.setViewportSize({ width, height: 800 });
    await dialog.evaluate(async node => {
      // Resizing can cancel a transition while the dialog switches layouts.
      await Promise.allSettled(node.getAnimations().map(animation => animation.finished));
    });
  }
  for (const width of [400, 600, 1100]) {
    await resizeDialog(width);
    const bounds = await dialog.boundingBox();
    const nav = await reviewTablet.boundingBox();
    const choice = await firstField.boundingBox();
    for (const control of [nav, choice]) {
      assert.ok(control.x >= bounds.x && control.x + control.width <= bounds.x + bounds.width);
    }
    if (width === 1100) assert.ok(nav.x + nav.width <= choice.x);
    if (width === 400) assert.ok(nav.y + nav.height <= choice.y);
  }
  assert.ok(await firstField.isDisabled() && await secondField.isDisabled());
  const recommended = dialog.getByText("Recommended", { exact: true });
  assert.equal(await recommended.count(), 0);
  const destination = entries.getByRole("checkbox", { name: /checked this destination/ });
  const tabletLabel = entries.locator("label").filter({ hasText: "https://travel.example.com" });
  await tabletLabel.getByText(/Base domain/).click();
  assert.ok(await destination.isChecked());
  await tabletLabel.getByText("https://travel.example.com", { exact: true }).click();
  assert.ok(!await destination.isChecked());
  await destination.click();
  assert.ok(await firstField.isDisabled() && await secondField.isDisabled());
  const passkeys = dialog.getByRole("combobox", { name: /^Passkey for / });
  const backupLabel = /Copy backup to Main account\s*\(Hidden custom field\)/;
  for (const [name, count] of [["Work laptop", 2], ["Personal phone", 1], ["Travel tablet", 1]]) {
    await button(`Review ${name}`, dialog).click();
    if (name === "Travel tablet") assert.ok(await destination.isChecked());
    else await destination.click();
    if (name === "Personal phone") {
      const row = entries.getByRole("rowheader", { name: "TOTP" }).locator("..");
      const skipped = row.getByRole("note").filter({ hasText: "TOTP won’t be copied" });
      await skipped.waitFor();
      await dialog.getByText("TOTP skipped · Key 2").waitFor();
      assert.ok(await skipped.evaluate(node => node.classList.contains("text-amber-800") &&
        node.classList.contains("dark:text-amber-300") && !!node.querySelector("svg")));
      await dialog.getByRole("combobox", { name: "TOTP for Personal phone" }).click();
      await option(backupLabel).click();
      assert.equal(await skipped.count(), 0);
      assert.equal(await dialog.getByText("TOTP skipped · Key 2").count(), 0);
    }
    assert.equal(await passkeys.count(), count);
    for (const [i, key] of (await passkeys.all()).entries()) {
      assert.equal(await key.innerText(), "Don’t copy");
      await key.click();
      assert.ok(await option(/Copy for sign-in.*already has/).isDisabled());
      await option(backupLabel).click();
      if (name === "Work laptop" && i === 0) {
        await entries.getByText("1 new hidden backup from Work laptop").waitFor();
        await entries.getByText("Work laptop stays active").waitFor();
        await entries.getByText("Hidden backups can’t sign in").waitFor();
      }
    }
    if (name === "Work laptop") {
      await entries.getByText("2 new hidden backups from Work laptop").waitFor();
      await entries.getByText("You can archive Work laptop in the next step").waitFor();
      await destination.click();
      await entries.getByText("Work laptop stays active").waitFor();
      await destination.click();
    }
  }
  await dialog.getByText(/5 hidden fields to add/).waitFor();
  assert.ok(await firstField.isChecked() && await secondField.isChecked());
  await recommended.waitFor();
  assert.equal(await button(/^Custom fields/, dialog).getAttribute("aria-expanded"), "true");
  const fieldsTable = dialog.getByRole("table", { name: "Custom field comparison" });
  assert.deepEqual(await fieldsTable.getByRole("columnheader").allTextContents(), ["Status", "Main account", "Travel tablet"]);
  assert.equal(await fieldsTable.locator("tbody td:first-of-type button").count(), 0);
  assert.equal(await fieldsTable.locator("tbody td:first-of-type").getByRole("checkbox").count(), 0);
  assert.equal(await fieldsTable.locator("tbody td:last-child").getByRole("checkbox").count(), 2);
  assert.equal(await button(/^Reveal custom fields for Travel tablet/, fieldsTable).count(), 2);
  for (const width of [400, 600, 1100]) {
    await resizeDialog(width);
    const columns = table => table.getByRole("columnheader").evaluateAll(cells => cells.map(cell => cell.getBoundingClientRect().x));
    assert.deepEqual(await columns(fieldsTable), await columns(entries));
    assert.ok(await fieldsTable.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  }
  assert.ok(!/Device label|Travel reference|Synthetic reference/.test(await dialog.innerHTML()));
  await button("Reveal custom fields for Travel tablet, entry 1", dialog).click();
  assert.equal((await dialog.innerText()).match(/Device label|Travel reference/g)?.length, 1);
  await button("Review Personal phone", dialog).click();
  await reviewTablet.click();
  assert.ok(!/Device label|Travel reference|Synthetic reference/.test(await dialog.innerHTML()));
  assert.match(await passkeys.innerText(), backupLabel);
  await secondField.press("Space");
  assert.ok(await firstField.isChecked() && !await secondField.isChecked());
  await recommended.waitFor({ state: "hidden" });
  const skipped = fieldsTable.getByRole("row").filter({ has: secondField }).getByText("Skipped", { exact: true });
  const skippedCount = reviewTablet.getByText("1 custom field skipped", { exact: true });
  for (const warning of [skipped, skippedCount]) {
    assert.ok(await warning.evaluate(node => node.closest(".text-amber-800")?.classList.contains("dark:text-amber-300")));
  }
  await button("Review Personal phone", dialog).click();
  await skippedCount.waitFor();
  await reviewTablet.click();
  assert.ok(await firstField.isChecked() && !await secondField.isChecked());
  await button("Review changes").click();
  const tabletCard = sourceCard("Travel tablet");
  await tabletCard.getByText("1 custom field skipped").waitFor();
  await tabletCard.getByText("1 custom field", { exact: true }).waitFor();
  assert.equal(await button("Archive Travel tablet").count(), 0);
  await button("Back").click();
  assert.ok(await firstField.isChecked() && !await secondField.isChecked());
  await firstField.click();
  await reviewTablet.getByText("2 custom fields skipped").waitFor();
  await button("Review changes").click();
  await tabletCard.getByText("2 custom fields skipped").waitFor();
  assert.equal(await button("Archive Travel tablet").count(), 0);
  assert.equal(await tabletCard.getByText(/^\d+ custom fields?$/).count(), 0);
  await tabletCard.getByText("Passkey 5 backup").waitFor();
  await button("Back").click();
  await firstField.click();
  await secondField.click();
  await recommended.waitFor();
  assert.equal(await reviewTablet.getByText(/custom fields? skipped/).count(), 0);
  await button("Review changes").click();
  for (const width of [400, 600, 1100]) {
    await resizeDialog(width);
    await preview.getByText("Main account", { exact: true }).waitFor();
    assert.equal(await preview.locator(".join-transfers").count(), 3);
    if (width === 400) {
      assert.ok(await preview.evaluate(node => node.querySelector(".join-kept").getBoundingClientRect().bottom
        <= node.querySelector(".join-source").getBoundingClientRect().top));
    } else await checkCopies(preview, 0, 1, 2);
    assert.ok(await preview.evaluate(node => {
      const bounds = node.getBoundingClientRect();
      const boxes = Array.from(node.querySelectorAll(".join-kept, .join-source bdi, .join-transfers, button[aria-pressed]"),
        element => element.getBoundingClientRect());
      return node.scrollWidth <= node.clientWidth && boxes.every((box, i) =>
        box.width && box.height && box.left >= bounds.left && box.right <= bounds.right &&
        boxes.slice(i + 1).every(other => box.right <= other.left || box.left >= other.right ||
          box.bottom <= other.top || box.top >= other.bottom));
    }), `Preview content must fit without overlap at ${width}px`);
  }
  const checks = button("Checks", dialog);
  assert.equal(await checks.getAttribute("aria-expanded"), "false");
  await checks.press("Enter");
  const fields = dialog.getByText("Add 5 hidden fields to Main account");
  await fields.waitFor();
  await dialog.getByText("Work laptop · 2 passkeys → 2 new hidden fields").waitFor();
  await dialog.getByText("Personal phone · 1 passkey + 1 TOTP key → 2 new hidden fields").waitFor();
  await dialog.getByText("Travel tablet · 1 passkey → 1 new hidden field").waitFor();
  await dialog.getByText("Copy 2 fields from Travel tablet").waitFor();
  const tablet = button("Archive Travel tablet");
  const laptop = button("Archive Work laptop");
  const phone = button("Archive Personal phone");
  await tabletCard.getByText("If archived, copy notes to Main account.").waitFor();
  await tabletCard.getByText("2 custom fields", { exact: true }).waitFor();
  for (const control of [tablet, laptop, phone]) assert.equal(await control.getAttribute("aria-pressed"), "false");
  await laptop.click();
  assert.equal(await laptop.getAttribute("aria-pressed"), "true");
  assert.equal(await phone.getAttribute("aria-pressed"), "false");
  await dialog.getByText("4 → 3 active · 1 archived · 4 total · 0 removed").waitFor();
  await phone.click();
  assert.equal(await tablet.getAttribute("aria-pressed"), "false");
  assert.ok(await fields.isVisible());
  await checks.click();
  await sourceCard("Work laptop").getByText("Passkeys 2, 3 backed up").waitFor();
  await tabletCard.getByText("Passkey 5 backup").waitFor();
  await sourceCard("Personal phone").getByText(/TOTP backup/).waitFor();
  await checkDestinations(preview, "Archive", ["Work laptop", "Personal phone"]);
  assert.equal(await preview.locator('.lucide-key-round[aria-hidden="true"]').count(), 3);
  await tabletCard.locator('.lucide-list[aria-hidden="true"]').waitFor();
  assert.doesNotMatch(await preview.innerText(), /Device label|Travel reference|Synthetic reference|https:/);
  await button("Join and archive 2 logins").waitFor();
  await tablet.click();
  await tabletCard.getByText("Notes", { exact: true }).waitFor();
  await tabletCard.getByText("2 custom fields", { exact: true }).waitFor();
  await tabletCard.locator('.lucide-list[aria-hidden="true"]').waitFor();
  await dialog.getByText("4 → 1 active · 3 archived · 4 total · 0 removed").waitFor();
  await button("Join and archive 3 logins").waitFor();
  await button("Keep Travel tablet active").click();
  assert.equal(await tabletCard.getByText("Notes", { exact: true }).count(), 0);
  await tabletCard.getByText("2 custom fields", { exact: true }).waitFor();
  for (const control of [laptop, phone]) assert.equal(await control.getAttribute("aria-pressed"), "true");
  await dialog.getByText("4 → 2 active · 2 archived · 4 total · 0 removed").waitFor();
  await button("Join and archive 2 logins").click();
  await button(/2 logins/).waitFor();
  await button("Progress 1").click();
  const applied = page.getByRole("region", { name: "Applied join" });
  await applied.getByRole("img", { name: /Work laptop. Archived. URL, Passkeys 2, 3 backed up.*Travel tablet. Remained active. URL, Passkey 5 backup, 2 custom fields/ }).waitFor();
  assert.deepEqual(await applied.locator(".archive tspan").allTextContents(), ["Archive", "Work laptop", "Personal phone"]);
  await button("All items 4").click();
  await page.getByRole("cell", { name: "Main account TOTP · Passkey 7 custom fields", exact: true }).waitFor();
  await tabletName.waitFor();
  for (const name of ["Work laptop", "Personal phone"]) {
    await page.getByRole("row").filter({ has: button(name) }).getByRole("cell", { name: "Archived", exact: true }).waitFor();
  }
  assert.equal(await page.getByText("Archived", { exact: true }).count(), 2);
  await button("Undo").click();
  assert.equal(await page.getByText("7 custom fields").count(), 0);
  await tabletName.waitFor();
  await button("Duplicates 1").click();
  await button(/4 logins/).waitFor();
});

test("login comparison marks exact matches and shares one URL approval across sources", async t => {
  const { page, button, dialog, sourceCard, choose, expand, unlock } = await launch(t);
  const items = ["Main", "Same", "Different"].map((name, i) => ({
    id: crypto.randomUUID(), name, type: 1, revisionDate: "2026-01-01T00:00:00Z",
    login: {
      username: "sample", password: i === 2 ? "private-other" : "private-same", totp: i === 2 ? "private-second" : "private-first",
      fido2Credentials: [{
        credentialId: "id", rpId: "example.com", keyValue: i === 2 ? "private-two" : "private-one",
        keyType: "public-key", keyAlgorithm: "ECDSA", keyCurve: "P-256", counter: "0",
        discoverable: "true", creationDate: "2025-01-01T00:00:00Z",
      }],
      uris: [{ uri: i === 2 ? "https://account.example.com" : "https://example.com", match: 0 }],
    },
  }));
  // Only the second passkey on Same matches Main. The first also appears on Different.
  items[1].login.fido2Credentials.unshift(items[2].login.fido2Credentials[0]);
  items[0].login.uris.push({ uri: "https://account.example.com", match: 1 });
  for (const i of [0, 2]) items[i].login.uris.push({ uri: "https://extra.example.com", match: 0, metadata: i });
  for (const i of [0, 1]) items[i].fields = [{ type: 1, name: "private-name", value: "private-value" }];
  for (const item of items.slice(1)) item.login.uris.push({ uri: "https://shared.example.com", match: 0 });
  const password = "Synthetic comparison test";
  const file = await runCryptoInWorker({ mode: "encrypt", json: JSON.stringify({ items }), password });
  assert.ok(file.ok);
  await unlock({ name: "test.json", mimeType: "application/json", buffer: Buffer.from(file.value) }, password);
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await expand();
  await button("Join").click();
  await choose("Main", "Keep");
  await choose("Same", "Join");
  await choose("Different", "Join");
  await button("Review join").click();

  const table = dialog.getByRole("table", { name: "Compare logins" });
  const shared = table.getByRole("checkbox", { name: /checked this destination.*shared\.example\.com/ });
  const cells = label => table.getByRole("rowheader", { name: label, exact: true }).locator("..").getByRole("cell");
  const matches = label => cells(label).last().getByText("Matches", { exact: true });
  assert.equal(await table.getByText(/TOTP won’t be copied/).count(), 0);
  assert.ok(!await shared.isChecked());
  assert.equal(await cells("Username").filter({ hasText: "sample" }).count(), 2);
  const passkeys = cells("Passkey");
  assert.equal(await passkeys.filter({ hasText: "Passkey 1 for example.com" }).count(), 2);
  await passkeys.last().getByText("Passkey 2 for example.com").waitFor();
  await passkeys.last().locator(".join-match").filter({ hasText: "Passkey 1 for example.com" }).waitFor();
  for (const label of ["Username", "Password", "URLs", "TOTP", "Passkey"]) {
    assert.ok(await matches(label).evaluate(node => !!node.closest(".join-match")));
  }
  await button(/^Custom fields/, dialog).click();
  await dialog.getByRole("region", { name: "Custom fields" }).getByText("Matches", { exact: true }).waitFor();
  const matchRow = dialog.getByRole("table", { name: "Custom field comparison" }).getByRole("row", { name: /^Matches/ });
  assert.equal(await matchRow.getByRole("checkbox").count(), 0);
  await button("Reveal custom fields for Main, entry 1", matchRow.getByRole("cell").first()).waitFor();
  await button("Reveal custom fields for Same, entry 1", matchRow.getByRole("cell").last()).waitFor();
  assert.ok(!(await dialog.innerHTML()).includes("private-"));
  await button("Reveal passkey 1 for Main", table).press("Enter");
  assert.ok((await passkeys.first().innerText()).includes("private-one"));
  assert.ok(!(await passkeys.last().innerHTML()).includes("private-"));
  await page.keyboard.press("Escape");
  await button("Reveal passkey 1 for Main", table).waitFor();
  assert.ok(!(await table.innerHTML()).includes("private-"));
  await button("Reveal passkey 2 for Same", table).click();
  const revealed = await passkeys.last().innerText();
  assert.ok(revealed.includes("private-two") && !revealed.includes("private-one"));
  await button("Hide passkey 2 for Same", table).click();
  assert.ok(!(await table.innerHTML()).includes("private-"));
  await shared.click();
  const passwords = cells("Password");
  const revealKept = button("Reveal password for Main", table);
  await revealKept.click();
  assert.ok((await passwords.first().innerText()).includes(items[0].login.password));
  assert.ok(!(await passwords.last().innerHTML()).includes("private-"));
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await revealKept.waitFor();
  assert.ok(!(await table.innerHTML()).includes("private-"));
  await revealKept.click();
  await button("Reveal password for Same", table).click();
  await button("Reveal passkey 1 for Same", table).click();
  await button("Review Different", dialog).click();
  assert.ok(await shared.isChecked());
  await passkeys.first().getByText("Passkey 1 for example.com").waitFor();
  await passkeys.last().getByText("Passkey 2 for example.com").waitFor();
  for (const label of ["Password", "URLs", "TOTP", "Passkey"]) assert.equal(await matches(label).count(), 0);
  assert.ok(!(await table.innerHTML()).includes("private-"));
  await button("Reveal password for Different", table).click();
  assert.ok((await passwords.last().innerText()).includes(items[2].login.password));
  assert.ok(!(await passwords.first().innerHTML()).includes("private-"));
  await button("Hide password for Different", table).click();
  assert.ok(!(await table.innerHTML()).includes("private-"));
  await dialog.getByText(/Conflicting URL match detection rules/).first().waitFor();
  await table.getByText(/URL properties differ/).waitFor();
  await table.getByText(/Passkey records differ/).waitFor();
  await shared.click();
  await button("Review Same", dialog).click();
  assert.ok(!await shared.isChecked());
  await shared.click();
  await button("Review changes").click();
  await button("1 URL", dialog).waitFor();
  for (const name of ["Same", "Different"]) await sourceCard(name).getByText("Shared URL").waitFor();
});

test("Verify and Checks agree on key numbers, archiving, access differences and skipped URLs", async t => {
  const { page, button, dialog, choose, expand, unlock, sourceCard } = await launch(t);
  const uri = "https://example.com";
  const items = ["Alpha", "Beta", "Plain", "Mixed", "HTTP"].map(name => ({
    name, type: 1, revisionDate: "2026-01-01T00:00:00Z",
    login: { username: "demo", password: "synthetic", uris: [{ uri, match: 0 }] },
  }));
  items[0].login.totp = "first-synthetic";
  items[1].login.totp = "second-synthetic";
  items[3].login.uris = [
    { uri, match: 0, metadata: 1 }, { uri: uri + "/new", match: 0 }, { uri: uri + "/future", match: 99 },
  ];
  items[4].login.httpAuthenticationEnabled = true;
  await unlockSynthetic(unlock, items);
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await expand();
  await page.getByRole("row", { name: /Beta.*Key 2/ }).waitFor();
  await button("Join").click();
  await choose("Beta", "Keep");
  for (const name of ["Alpha", "Plain", "Mixed", "HTTP"]) await choose(name, "Join");
  await button("Review join").click();
  await button("Review Alpha").click();
  const totp = dialog.getByRole("table", { name: "Compare logins" }).getByRole("row", { name: /^TOTP / });
  await totp.getByRole("cell").first().getByText("Key 2", { exact: true }).waitFor();
  await totp.getByRole("cell").last().getByText("Key 1", { exact: true }).waitFor();
  await button("Review Plain").getByText("Nothing to copy · Will be archived").waitFor();
  await button("Review Mixed").getByText("2 URLs skipped").click();
  await dialog.getByText(/URL properties differ/).waitFor();
  await button("Review changes").click();
  await sourceCard("Plain").getByText("Will be archived").waitFor();
  await sourceCard("HTTP").getByText(/Different HTTP authentication/).waitFor();
  await button("Checks", dialog).click();
  await dialog.getByText("1 to add · 2 skipped").waitFor();
  await dialog.getByText(/Some credentials or access settings differ/).waitFor();
  await button("Join and archive 1 login").click();
  await button("Archived 1").click();
  await button("Plain").waitFor();
  await button("Undo").click();
  await button("Archived 0").waitFor();
});

test("shared keys, notes and fields keep independent approvals and match the encrypted export", async t => {
  const { page, button, dialog, choose, expand, unlock, option, preview, sourceCard, save } = await launch(t);
  const items = ["Main", "First", "Second"].map((name, i) => ({
    name, type: 1, revisionDate: "2026-01-01T00:00:00Z",
    login: {
      username: "demo", password: "synthetic", uris: [{ uri: "https://example.com", match: 0 }],
      totp: i ? "synthetic-shared" : "synthetic-main",
      fido2Credentials: i ? [{ credentialId: "test", rpId: "example.com", keyValue: "synthetic-credential" }] : [],
    },
    notes: i ? "Synthetic paragraph" : "",
    fields: i ? [{ name: "Synthetic linked", value: null, type: 3, linkedId: 100 }] : [],
  }));
  await unlockSynthetic(unlock, items);
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await expand();
  await button("Join").click();
  await choose("Main", "Keep");
  await choose("First", "Join");
  await choose("Second", "Join");
  await button("Review join").click();
  for (const name of ["Second", "First"]) {
    await button("Review " + name).click();
    for (const kind of ["TOTP", "Passkey"]) {
      await dialog.getByRole("combobox", { name: kind + " for " + name }).click();
      await option(name === "Second" ? /Copy backup to Main/ : /Share backup on Main/).click();
    }
    assert.ok(await dialog.getByRole("checkbox", { name: "Copy custom field 1 from " + name }).isChecked());
  }
  await button("Reveal custom fields for First, entry 1", dialog).click();
  await dialog.getByText(/Linked to Username/).waitFor();
  await button("Review changes").click();
  await button("Archive First").click();
  await button("Join and archive 1 login").waitFor();
  await button("Archive Second").click();
  await sourceCard("First").getByText("TOTP shares new backup").waitFor();
  await sourceCard("First").getByText("Passkey 1 shares new backup").waitFor();
  await sourceCard("Second").getByText("Shares 1 custom field").waitFor();
  await sourceCard("Second").getByText("Notes already included").waitFor();
  await button("Custom field details", preview).click();
  await preview.getByText("Field 1 · Shared").waitFor();
  assert.doesNotMatch(await preview.innerText(), /Synthetic linked|Synthetic paragraph|synthetic-/);
  await button("Join and archive 2 logins").click();
  await button("Progress 1").click();
  const applied = page.getByRole("region", { name: "Applied join" });
  await applied.getByRole("img", { name: /TOTP shares new backup.*Notes already included.*Shares 1 custom field/ }).waitFor();
  await button("Custom field details", applied).click();
  await applied.getByText("Field 1 · Shared").waitFor();
  const password = "Synthetic shared backup check";
  const file = await save(password);
  const opened = await runCryptoInWorker({ mode: "decrypt", json: await readFile(file, "utf8"), password });
  assert.ok(opened.ok);
  const [main, ...sources] = JSON.parse(opened.value).items;
  assert.equal(main.fields.length, 3);
  assert.equal(main.fields.filter(f => f.type === 1).length, 2);
  assert.equal(main.fields.find(f => f.type === 3).linkedId, 100);
  assert.ok(main.notes === items[1].notes);
  assert.ok(sources.every(({ archivedDate, ...rest }, i) => archivedDate && isDeepStrictEqual(rest, items[i + 1])));
});

test("kept-only fields stay on the left and choosing a shared TOTP resolves its skipped warnings", async t => {
  const { button, dialog, choose, expand, unlock, option } = await launch(t);
  const items = ["Main", "Plain", "First", "Second"].map(name => ({
    name, type: 1, revisionDate: "2026-01-01T00:00:00Z",
    login: { username: "sample", password: "synthetic", uris: [{ uri: "https://example.com", match: 0 }] },
  }));
  items[0].fields = [{ name: "private-name", value: "private-value", type: 1 }];
  items[2].login.totp = items[3].login.totp = "private-totp";
  await unlockSynthetic(unlock, items);
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await expand();
  await button("Join").click();
  await choose("Main", "Keep");
  await choose("Plain", "Join");
  await button("Review join").click();
  const fields = dialog.getByRole("table", { name: "Custom field comparison" });
  await button("Reveal custom fields for Main, entry 1", fields.getByRole("cell").first()).waitFor();
  assert.equal(await fields.getByRole("cell").last().innerText(), "—");
  assert.equal(await fields.getByRole("checkbox").count(), 0);
  await button("Back").click();
  await choose("First", "Join");
  await choose("Second", "Join");
  await button("Review join").click();
  await button("Review First").click();
  assert.equal(await dialog.getByText(/TOTP skipped/).count(), 2);
  await dialog.getByRole("combobox", { name: "TOTP for First" }).click();
  await option("Use as active TOTP").click();
  await button("Review Second").click();
  assert.equal(await dialog.getByText(/TOTP skipped|TOTP won’t be copied/).count(), 0);
  await dialog.getByText("From First").waitFor();
  assert.ok(!(await dialog.innerHTML()).includes("private-"));
});

test("a conflicting field stays masked and copies under a numbered name without overwriting either login", async t => {
  const { button, dialog, sourceCard, choose, expand, unlock, save } = await launch(t);
  const items = ["Main", "Source"].map(name => ({
    id: crypto.randomUUID(), name, type: 1, revisionDate: "2026-01-01T00:00:00Z",
    fields: [{ name: "private-label", type: 1, value: "private-" + name }],
    login: { username: "sample", password: "synthetic", uris: [{ uri: "https://example.com", match: 0 }] },
  }));
  items[1].fields.push({ name: "private-extra", type: 0, value: "private-new" });
  await unlockSynthetic(unlock, items);
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await expand();
  await button("Join").click();
  await choose("Main", "Keep");
  await choose("Source", "Join");
  await button("Review join").click();
  const fieldChoice = dialog.getByRole("checkbox", { name: "Copy custom field 1 from Source" });
  assert.ok(await fieldChoice.isEnabled() && await fieldChoice.isChecked());
  await fieldChoice.click();
  await button("Manual join").click();
  await button("Automatic join").click();
  assert.ok(!await fieldChoice.isChecked());
  await button("Review Source").getByText("1 custom field skipped").waitFor();
  await button("Review changes").click();
  await sourceCard("Source").getByText("1 custom field skipped").waitFor();
  assert.equal(await button("Archive Source").count(), 0);
  await button("Back").click();
  await fieldChoice.click();
  await button(/^Custom fields.*1 to rename/, dialog).waitFor();
  await dialog.getByText("Both values will be kept. The incoming field gets a numbered name.").waitFor();
  const fieldsTable = dialog.getByRole("table", { name: "Custom field comparison" });
  const conflict = fieldsTable.getByRole("row", { name: /Reveal custom fields for Main, entry 1/ });
  await button("Reveal custom fields for Main, entry 1", conflict.getByRole("cell").first()).waitFor();
  await button("Reveal custom fields for Source, entry 1", conflict.getByRole("cell").last()).waitFor();
  const extra = fieldsTable.getByRole("row", { name: /^New/ });
  assert.equal(await extra.getByRole("cell").first().innerText(), "—");
  await button("Reveal custom fields for Source, entry 2", extra.getByRole("cell").last()).waitFor();
  assert.ok(!(await dialog.innerHTML()).includes("private-"));
  await button("Reveal custom fields for Source, entry 1", dialog).click();
  const one = await dialog.innerHTML();
  assert.ok(one.includes("private-Source") && one.includes("Copy as private-label (2)") && !/private-Main|private-new/.test(one));
  assert.ok(await fieldChoice.isChecked());
  await button("Reveal custom fields for Main, entry 1", dialog).click();
  assert.ok((await dialog.innerText()).includes("private-Main"));
  await button("Review changes").click();
  const source = sourceCard("Source");
  const archive = button("Archive Source", source);
  assert.equal(await archive.getAttribute("aria-pressed"), "false");
  assert.ok(await button("Apply local join", dialog).isEnabled());
  const transfer = source.getByText("2 custom fields · 1 renamed to avoid conflict", { exact: true });
  await transfer.waitFor();
  assert.ok(!(await dialog.innerHTML()).includes("private-"));
  await archive.click();
  await transfer.waitFor();
  assert.ok(!(await dialog.innerHTML()).includes("private-"));
  await button("Join and archive 1 login").click();
  await dialog.waitFor({ state: "hidden" });

  const password = "Synthetic field comparison";
  const target = await save(password);
  const saved = await runCryptoInWorker({ mode: "decrypt", json: await readFile(target, "utf8"), password });
  assert.ok(saved.ok);
  const [kept, archived] = JSON.parse(saved.value).items;
  assert.ok(isDeepStrictEqual(kept.fields, [
    ...items[0].fields, { ...items[1].fields[0], name: "private-label (2)" }, items[1].fields[1],
  ]));
  assert.ok(Date.parse(archived.archivedDate) && isDeepStrictEqual(archived, { ...items[1], archivedDate: archived.archivedDate }));
});

test("review and removal explain repeated URLs and Progress preserves masked skipped transfers", async t => {
  const { button, dialog, sourceCard, page, choose, expand, option, unlock, save } = await launch(t);
  const items = ["Main", "Protected", "Repeated"].map(name => ({
    name, type: 1, revisionDate: "2026-01-01T00:00:00Z",
    login: { username: "demo", password: "synthetic", uris: [{ uri: "https://example.com", match: 0 }] },
  }));
  const protectedLogin = items[1].login;
  protectedLogin.totp = "private-totp";
  protectedLogin.fido2Credentials = [{ credentialId: "test", keyValue: "private-key", rpId: "example.com" }];
  protectedLogin.uris.push({ uri: "https://example.com/private-path", match: 3 });
  const repeated = { uri: "https://example.com/private-copy", match: 0 };
  items[2].login.uris.push(repeated, { ...repeated });
  await unlockSynthetic(unlock, items);
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await expand();
  await button("Join").click();
  await choose("Main", "Keep");
  await choose("Protected", "Join");
  await choose("Repeated", "Join");
  await button("Review join").click();
  await button("Review changes").click();
  const combined = "2 identical URL records combined into 1";
  await sourceCard("Repeated").getByText(combined).waitFor();
  await dialog.getByRole("combobox", { name: "Original logins" }).click();
  await option("Remove duplicates from export").click();
  await button("Review removal").click();
  const confirm = page.getByRole("dialog", { name: "Remove 1 login from the export?" });
  await confirm.getByText(combined).waitFor();
  await button("Join and remove 1 login", confirm).click();
  await button("Progress 1").click();
  const applied = page.getByRole("region", { name: "Applied join" });
  await applied.getByRole("img", { name: /Repeated. Removed from export.*2 identical URL records combined into 1/ }).waitFor();
  await applied.getByText(/Protected · 1 URL skipped · TOTP skipped · Key 1 · Passkey 1 skipped/).waitFor();
  assert.doesNotMatch(await applied.innerHTML(), /private-|https:\/\/example/);
  const password = "Synthetic removal test";
  const path = await save(password);
  const saved = await runCryptoInWorker({ mode: "decrypt", json: await readFile(path, "utf8"), password });
  assert.ok(saved.ok);
  const current = JSON.parse(saved.value).items;
  assert.equal(current.length, 2);
  assert.ok(isDeepStrictEqual(current[1], items[1]));
  assert.ok(isDeepStrictEqual(current[0].login.uris, [...items[0].login.uris, repeated]));
});

test("join preview shows every original as text and Progress pages the archived logins", async t => {
  const { button, dialog, preview, sourceCard, choose, expand, unlock, option, page } = await launch(t);
  const name = "<b>Travel</b> --> X";
  const items = ["Main", name, "B", "C", "D", "E"].map(name => ({
    name, type: 1, revisionDate: "2026-01-01T00:00:00Z",
    login: { username: "sample", password: "synthetic", uris: [{ uri: "https://example.com", match: 0 }] },
  }));
  const password = "Synthetic diagram test";
  const file = await runCryptoInWorker({ mode: "encrypt", json: JSON.stringify({ items }), password });
  assert.ok(file.ok);
  await unlock({ name: "test.json", mimeType: "application/json", buffer: Buffer.from(file.value) }, password);
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await expand();
  await button("Join").click();
  await choose("Main", "Keep");
  for (const source of items.slice(1)) await choose(source.name, "Join");
  await button("Review join").click();
  await button("Review changes").click();
  await sourceCard(name).getByText(name, { exact: true }).waitFor();
  assert.equal(await preview.locator("b, a").count(), 0);
  assert.equal(await preview.getByText("Nothing copied").count(), 5);
  assert.equal(await preview.getByText("Will be archived").count(), 5);
  assert.equal(await button("Next", dialog).count(), 0);
  const maps = preview.locator(".join-map");
  assert.deepEqual(await maps.evaluateAll(nodes => nodes.map(node => node.querySelectorAll(".join-source").length)), [4, 1]);
  assert.equal(await preview.getByText("Main", { exact: true }).count(), 2);
  await checkCopies(preview);
  await checkDestinations(preview, "Archive", [name, "B", "C", "D"], ["E"]);
  await dialog.getByRole("combobox", { name: "Original logins" }).click();
  await option("Remove duplicates from export").click();
  await sourceCard("E").getByText(/Will be removed/).waitFor();
  assert.equal(await preview.getByText(/Excluded with login/).count(), 5);
  await checkDestinations(preview, "Remove from export", [name, "B", "C", "D"], ["E"]);
  await button("Review removal").click();
  await button("Join and remove 5 logins").waitFor();
  await page.keyboard.press("Escape");
  await button("Review removal").waitFor();
  await dialog.getByRole("combobox", { name: "Original logins" }).click();
  await option("Keep duplicates active").click();
  await sourceCard("E").getByText("Stays active").waitFor();
  assert.equal(await preview.getByText("Stays active").count(), 5);
  assert.equal(await preview.getByText(/Excluded with login/).count(), 0);
  await checkDestinations(preview);
  assert.ok(await button("Apply local join").isDisabled());
  await dialog.getByRole("combobox", { name: "Original logins" }).click();
  await option("Archive duplicates").click();
  await button("Join and archive 5 logins").click();
  await button("Progress 1").click();
  const applied = page.getByRole("region", { name: "Applied join" });
  await applied.locator(".archived tspan").filter({ hasText: name }).waitFor();
  assert.equal(await applied.locator("svg b, svg a").count(), 0);
  assert.equal(await applied.locator('.edge[data-ast$=">kept"] path').count(), 0);
  await button("Next").click();
  await applied.getByRole("img", { name: /Kept Main. E. Archived. Nothing copied/ }).waitFor();
  assert.deepEqual(await applied.locator(".archive tspan").allTextContents(), ["Archive", "E"]);
  await button(/^Undo/).click();
  await page.getByText(/No joins yet/).waitFor();
  assert.equal(await applied.count(), 0);
});

test("diagram distinguishes similar names, shared URLs and app addresses", async t => {
  const { page, button, dialog, preview, sourceCard, box, choose, expand, unlock } = await launch(t);
  const east = "Company login East - Production";
  const west = "Company login West - Production";
  const items = ["Main", east, west, "   "].map((name, i) => ({
    name, type: 1, revisionDate: i === 2 ? null : "2026-01-01T00:00:00Z",
    login: { username: "sample", password: "synthetic", uris: [{ uri: "https://example.com", match: 0 }] },
  }));
  for (const item of items.slice(1, 3)) item.login.uris.push({ uri: "https://shared.example.com", match: 0 });
  items[1].login.uris.push({ uri: "https://first.example.com", match: 0 }, { uri: "https://second.example.com", match: 0 });
  items[3].login.uris.push({ uri: "androidapp://com.example.mobile", match: 0 });
  const password = "Synthetic diagram test";
  const file = await runCryptoInWorker({ mode: "encrypt", json: JSON.stringify({ items }), password });
  assert.ok(file.ok);
  await unlock({ name: "test.json", mimeType: "application/json", buffer: Buffer.from(file.value) }, password);
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await expand();
  await button("Join").click();
  await choose("Main", "Keep");
  for (const name of [east + " · Item 2", west + " · Item 3", "Item 4"]) await choose(name, "Join");
  await button("Review join").click();
  await box(/checked this destination.*androidapp/).click();
  await button("Review changes").click();
  await button("4 URLs", dialog).waitFor();
  const eastCard = sourceCard(east + " · Item 2");
  const westCard = sourceCard(west + " · Item 3");
  await eastCard.getByText("2 URLs", { exact: true }).waitFor();
  await eastCard.getByText("Shared URL").waitFor();
  await eastCard.getByText("Will be archived").waitFor();
  await westCard.getByText("Shared URL").waitFor();
  await westCard.getByText("Stays active").waitFor();
  await westCard.getByText(/Cannot compare modification dates/).waitFor();
  await sourceCard("Item 4").getByText("1 URL", { exact: true }).waitFor();
  await sourceCard("Item 4").getByText("Will be archived").waitFor();
  await checkDestinations(preview, "Archive", [east + " · Item 2", "Item 4"]);
  assert.doesNotMatch(await preview.innerText(), /Website|androidapp|https:/);
  await button("Join and archive 2 logins").click();
  await button("Compare JSON").click();
  await dialog.getByRole("heading", { name: "Modified items (3)" }).waitFor();
  for (const name of [east + " · Item 2", "Item 4"]) {
    await dialog.locator("p").filter({ hasText: name }).getByText("Archived", { exact: true }).waitFor();
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await button("Undo").click();
});

test("archive, export, then remove shows restoration counts only on Reset", async t => {
  const { button, dialog, preview, page, choose, expand, unlock, save } = await launch(t);
  const items = ["Main", "First", "Second"].map(name => ({
    name, type: 1, id: crypto.randomUUID(), revisionDate: "2026-01-01T00:00:00Z",
    notes: "private-note", fields: [{ name: "private-label", value: "private-value", type: 1 }],
    login: { username: "sample", password: "synthetic", uris: [{ uri: "https://example.com", match: 0 }] },
  }));
  items[2].folderId = "private-folder";
  items[2].favorite = true;
  const previous = { id: crypto.randomUUID(), name: "Previously archived", type: 2, archivedDate: "2020-02-01T00:00:00Z" };
  items.unshift(previous);
  const password = "Synthetic archive test";
  const file = await runCryptoInWorker({ mode: "encrypt", json: JSON.stringify({ items }), password });
  assert.ok(file.ok);
  await unlock({ name: "test.json", mimeType: "application/json", buffer: Buffer.from(file.value) }, password);
  await button("Archived 1").click();
  const archiveSearch = page.getByLabel("Search archived items");
  await archiveSearch.fill("first");
  await page.getByText("0 of 1 item", { exact: true }).waitFor();
  await page.getByText("No matching items.").waitFor();
  await button("All items 4").click();
  assert.equal(await page.getByLabel("Search vault").inputValue(), "");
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
      await button("Join and archive 1 login").click();
      await save(password);
    } else {
      await dialog.getByRole("combobox", { name: "Original logins" }).click();
      await page.getByRole("option", { name: "Remove duplicates from export" }).click();
      await dialog.getByText(/2 → 1 active · 0 newly archived · 1 removed/).waitFor();
      await preview.getByText("Already on kept login · notes, 1 custom field").waitFor();
      await preview.getByText("Excluded with login · login name, folder assignment, favorite status, item ID").waitFor();
      assert.doesNotMatch(await preview.innerHTML(), /private-/);
      await button("Review removal").click();
      const confirm = page.getByRole("dialog", { name: "Remove 1 login from the export?" });
      await confirm.getByText("Second", { exact: true }).waitFor();
      await confirm.getByText(/Different folder · Different favorite status/).waitFor();
      assert.ok(!(await confirm.innerHTML()).includes("private-"));
      await button("Join and remove 1 login", confirm).click();
    }
  }
  await button("Duplicates 0").waitFor();
  await button("Archived 2").click();
  assert.equal(await archiveSearch.inputValue(), "first");
  await page.getByText("1 of 2 items", { exact: true }).waitFor();
  await button("Clear search").click();
  const archivedRows = page.getByRole("table").locator("tbody tr");
  assert.equal(await archivedRows.count(), 2);
  assert.match(await archivedRows.first().innerText(), /^First/);
  assert.match(await archivedRows.last().innerText(), /^Previously archived/);
  assert.equal(await button("Open in Bitwarden").count(), 2);
  await button("Progress 2").click();
  const joins = button(/Main/);
  const graph = page.getByRole("region", { name: "Applied join" }).getByRole("img");
  await graph.waitFor();
  assert.equal(await joins.count(), 2);
  assert.equal(await joins.first().getAttribute("aria-pressed"), "true");
  assert.match(await graph.getAttribute("aria-label"), /Second. Removed from export/);
  assert.deepEqual(await graph.locator(".removal tspan").allTextContents(), ["Removed from export", "Second"]);
  await page.getByText("Already on kept login · notes, 1 custom field").waitFor();
  assert.doesNotMatch(await page.getByRole("region", { name: "Applied join" }).innerHTML(), /private-/);
  await joins.last().click();
  await graph.locator(".archive").waitFor();
  assert.equal(await page.getByText(/Excluded with login/).count(), 0);
  assert.deepEqual(await graph.locator(".archive tspan").allTextContents(), ["Archive", "First"]);
  assert.equal(await joins.last().getAttribute("aria-pressed"), "true");
  await button("Close vault").click();
  await dialog.getByText(/discard your unexported changes/).waitFor();
  assert.equal(await dialog.getByText(/Local changes|Items to unarchive|Removed items to restore/).count(), 0);
  await button("Cancel").click();
  await button("Reset changes").click();
  await dialog.getByText("Items to unarchive").waitFor();
  await dialog.getByText("Removed items to restore").waitFor();
  await button("Reset changes", dialog).click();
  await page.getByText(/No joins yet/).waitFor();
  assert.equal(await graph.count(), 0);
  await button("Archived 1").click();
  await page.getByRole("cell", { name: "Secure note" }).waitFor();
  assert.equal(await page.locator("time").getAttribute("datetime"), previous.archivedDate);
  await button("All items 4").click();
  assert.equal(await page.getByText("Archived", { exact: true }).count(), 1);
  await page.getByText(/Original vault restored/).waitFor();
  await button("Close vault").click();
  await button("Discard and close vault").click();
});

test("copy notes and a hidden field alongside passkeys and TOTP and export the intact archive", async t => {
  const { page, button, box, option, dialog, preview, sourceCard, choose, expand, unlock, save } = await launch(t);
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
  for (const n of [1, 2]) await dialog.getByText(`Passkey ${n} for example.com`).waitFor();
  assert.equal(await first.innerText(), "Don’t copy");
  await box(/checked this destination/).click();
  await button("Review changes").click();
  const source = sourceCard("Source");
  await source.getByText("Stays active").waitFor();
  assert.equal(await dialog.getByRole("combobox", { name: "Original logins" }).count(), 0);
  await button("Back").click();
  await first.click();
  await option("Copy for sign-in").click();
  await second.click();
  await option("Copy backup to Main").click();
  await dialog.getByText("Passkey 1 for sign-in", { exact: true }).waitFor();
  await dialog.getByText("1 new hidden backup from Source", { exact: true }).waitFor();
  await button("Review changes").click();
  await source.getByText("Passkey 1 active").waitFor();
  await source.getByText("Passkey 2 backup").waitFor();
  assert.equal(await source.getByText("1 custom field", { exact: true }).count(), 0);
  await button("Back").click();
  await button("Manual join").click();
  assert.equal(await second.count(), 0);
  await button("Automatic join").click();
  assert.equal(await first.innerText(), "Don’t copy");
  assert.equal(await second.innerText(), "Don’t copy");
  await second.click();
  await option("Copy for sign-in").click();
  await dialog.getByRole("combobox", { name: "TOTP for Source" }).click();
  await option("Copy backup to Main").click();
  await button("Review changes").click();
  await source.getByText("Stays active").waitFor();
  assert.equal(await button("Archive Source").count(), 0);
  await button("Back").click();
  await first.click();
  assert.ok(await option(/Copy for sign-in.*Clear the other/).isDisabled());
  await option("Copy backup to Main").click();
  await button("Review changes").click();
  await button("Checks", dialog).click();
  await dialog.getByText("Copy from Source · Passkey 2").waitFor();
  await dialog.getByText("Add 2 hidden fields").waitFor();
  await button("Checks", dialog).click();
  const archive = button("Archive Source", source);
  await source.getByText("If archived, copy notes to Main.").waitFor();
  await source.getByText("1 custom field", { exact: true }).waitFor();
  assert.equal(await archive.getAttribute("aria-pressed"), "false");
  await archive.click();
  await button("Join and archive 1 login").waitFor();
  await button("Back").click();
  assert.match(await first.innerText(), /Copy backup to Main\s*\(Hidden custom field\)/);
  assert.equal(await second.innerText(), "Copy for sign-in");
  await button("Review changes").click();
  assert.equal(await archive.getAttribute("aria-pressed"), "false");
  await archive.click();
  await dialog.getByText("2 → 1 active · 1 archived · 2 total · 0 removed").waitFor();
  await source.getByText("Passkey 2 active").waitFor();
  await source.getByText("Passkey 1 backup").waitFor();
  await source.getByText("Notes", { exact: true }).waitFor();
  await source.getByText("1 custom field", { exact: true }).waitFor();
  const sensitive = /passkey-fixture-|synthetic-(totp|note|field)-/;
  assert.ok(!sensitive.test(await preview.innerHTML()));
  assert.equal(await dialog.getByText(sensitive).count(), 0);
  await button("Join and archive 1 login").click();
  await dialog.waitFor({ state: "hidden" });
  await button("Progress 1").click();
  const applied = page.getByRole("region", { name: "Applied join" });
  await applied.getByRole("img", { name: /Passkey 2 active.*TOTP backup.*Passkey 1 backup.*Notes, 1 custom field/ }).waitFor();
  assert.equal(await applied.locator(".edgeLabel .lucide-shield-check").count(), 1);
  assert.equal(await applied.locator(".edgeLabel .lucide-key-round").count(), 2);
  assert.equal(await applied.locator(".edgeLabel .lucide-list").count(), 1);
  assert.doesNotMatch(await applied.innerText(), /[◆●☰]/);
  assert.ok(!sensitive.test(await applied.innerHTML()));
  await button("All items 2").click();
  await button("Main").click();
  await dialog.getByText("3 custom fields").waitFor();
  assert.ok(!sensitive.test(await dialog.innerHTML()));
  const backup = dialog.getByText(/Passkey backup$/).locator("..");
  await button(/^Reveal custom fields/, backup).click();
  const single = await dialog.textContent();
  assert.ok(single.includes("passkey-fixture-key-1") && !/passkey-fixture-key-2|synthetic-totp-/.test(single));
  await button("Reveal all", dialog).click();
  await dialog.getByText(/synthetic-field-value/).waitFor();
  const visible = await dialog.textContent();
  for (const value of ["passkey-fixture-key-1", "passkey-fixture-key-2", "synthetic-totp-0", "synthetic-totp-1"]) {
    assert.ok(visible.includes(value));
  }
  await button("Hide all", dialog).click();
  assert.ok(!sensitive.test(await dialog.innerHTML()));
  await button("Reveal JSON", dialog).click();
  const itemJson = dialog.getByRole("region", { name: "Item JSON" });
  const inspected = JSON.parse(await itemJson.textContent());
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await itemJson.waitFor({ state: "hidden" });
  assert.ok(!sensitive.test(await dialog.innerHTML()));
  await button("Close", dialog).click();
  await button("Compare JSON").click();
  await dialog.getByRole("region", { name: "JSON comparison" }).waitFor();
  assert.equal(await dialog.getByText(sensitive).count(), 0);
  await page.keyboard.press("Escape");

  const target = await save(password);
  const saved = await runCryptoInWorker({ mode: "decrypt", json: await readFile(target, "utf8"), password });
  assert.ok(saved.ok);
  const [kept, archived] = JSON.parse(saved.value).items;
  assert.ok(isDeepStrictEqual(inspected, kept));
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
  const { button, dialog, page, preview, sourceCard, choose, expand, box, option } = await launch(t);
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
  await option("Copy backup to Demo protected login").click();
  await button("Manual join").click();
  assert.equal(await dropdown.count(), 0);
  await button("Automatic join").click();
  assert.equal(await dropdown.innerText(), "Leave unchanged");
  await dropdown.click();
  await option("Copy backup to Demo protected login").click();
  await button("Review changes").click();
  const source = sourceCard("Demo same-domain login");
  await dialog.getByText(/URL requires verification/).waitFor();
  await source.getByText(/Different TOTP configuration/).waitFor();
  await source.getByText("Stays active").waitFor();
  await dialog.getByText("5 → 5 items · 0 removed").waitFor();
  assert.equal(await dialog.getByRole("combobox").count(), 0);
  assert.equal(await button(/^(Archive|Remove) Demo/).count(), 0);
  await button("Back").click();
  await box(/checked this destination/).click();
  await button("Review changes").click();
  const archive = button("Archive Demo same-domain login", source);
  await archive.click();
  const action = dialog.getByRole("combobox", { name: "Original logins" });
  await action.click();
  await page.getByRole("option", { name: "Remove duplicates from export" }).click();
  assert.equal(await button(/^(Archive|Remove) Demo/).count(), 0);
  await source.getByText(/Different TOTP configuration/).waitFor();
  await dialog.getByText("5 → 5 items · 0 removed").waitFor();
  await action.click();
  await page.getByRole("option", { name: "Archive duplicates" }).click();
  assert.equal(await archive.getAttribute("aria-pressed"), "false");
  // Save the backup first, then archive its source in a separate join.
  await button("Apply local join").click();
  await button("Duplicates 1").waitFor();
  await expand();
  await button("Join").click();
  await choose("Demo protected login", "Keep");
  await choose("Demo same-domain login", "Join");
  await button("Review join").click();
  await dropdown.click();
  const existingBackup = /Use existing backup on Demo protected login\s*\(Hidden custom field\)/;
  await option(existingBackup).click();
  assert.match(await dropdown.innerText(), existingBackup);
  await button("Review changes").click();
  await source.getByText(/TOTP uses existing backup/).waitFor();
  await checkCopies(preview);
  await button("Checks", dialog).click();
  await dialog.getByText("Already saved", { exact: true }).waitFor();
  assert.equal(await archive.getAttribute("aria-pressed"), "false");
  assert.ok(await button("Apply local join").isDisabled());
  await archive.click();
  await dialog.getByText("5 → 4 active · 1 archived · 5 total · 0 removed").waitFor();
  await button("Join and archive 1 login").click();
  await button("Progress 2").click();
  const applied = page.getByRole("region", { name: "Applied join" });
  await applied.getByRole("img", { name: /Demo same-domain login. Archived.*TOTP uses existing backup/ }).waitFor();
  assert.equal(await applied.locator(".edge-pattern-solid .marker").count(), 0);
  await button("All items 5").click();
  await button("Compare JSON").waitFor();
  await button("Undo").click();
  await button("Archived 0").waitFor();
  await button("Undo").click();
  assert.equal(await button("Compare JSON").count(), 0);
});

test("manual review after a local join still lists both original URLs and warns about attachments", async t => {
  const { page, button, box, dialog, sourceCard, choose, expand, unlock } = await launch(t);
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
  await button("Review join").click();
  const accountUrl = box(/Include https:\/\/account/);
  assert.ok(await accountUrl.isChecked());
  await accountUrl.click();
  await dialog.getByRole("status").getByText("1 URL to add. 1 skipped.").waitFor();
  await button("Review changes").click();
  await dialog.getByText("Excluded from this join").waitFor();
  await sourceCard("Source").getByText("Stays active").waitFor();
  await button("Apply local join").click();
  await dialog.waitFor({ state: "hidden" });
  await selectPair();
  await button("Review join").click();
  await button("Manual join").click();
  await dialog.getByText(/Manual review uses the main login from the original export/).waitFor();
  await accountUrl.click();
  await button("Review changes").click();
  await dialog.getByText("Keep Source active").waitFor();
  assert.equal(await button("Copy https://account.example.com", dialog).count(), 0);
  await button("Back").click();
  assert.ok(!await accountUrl.isChecked());
  await accountUrl.click();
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
  await button("Back").click();
  await button("Review changes").click();
  assert.equal(await dialog.getByRole("combobox", { name: "Original logins" }).innerText(), "Keep duplicates active");
  await sourceCard("Source").getByText("Stays active").waitFor();
  await dialog.getByText("2 → 2 items · 0 removed").waitFor();
  await button("Apply local join").click();
  await selectPair();
  await button("Review join").click();
  await button("Review changes").click();
  await dialog.getByText("2 → 1 active · 1 archived · 2 total · 0 removed").waitFor();
  await button("Join and archive 1 login").click();
  await button("Duplicates 0").waitFor();
  await button("Progress 2").click();
  const applied = page.getByRole("region", { name: "Applied join" });
  await applied.getByRole("img", { name: /Source. Archived. Nothing copied/ }).waitFor();
  await button("Reset changes").click();
  await dialog.getByText("Items to unarchive").waitFor();
  await button("Cancel", dialog).click();
  await button(/^Undo/).click();
  await button("Progress 1").waitFor();
  await applied.getByRole("img", { name: /Source. Remained active. 2 URLs/ }).waitFor();
  await button("Reset changes").click();
  assert.equal(await dialog.getByText("Items to unarchive").count(), 0);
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
  await page.getByRole("cell", { name: "Login 4 Invalid TOTP", exact: true }).waitFor();
  await page.getByText("Page 1 of 13").waitFor();
  await box("Select Login 0 for join").click();
  await button("Next").click();
  await box("Select Login 200 for join").click();
  await page.getByText("2 selected").waitFor();
  await button("Join selected").click();
  assert.equal(await dialog.getByRole("radio", { checked: true }).count(), 2);
  await button("Cancel").click();
  await button("Clear selection").click();
  await button("Login 200").click();
  await dialog.getByRole("heading", { name: "Login 200" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByText("Page 2 of 13").waitFor();
  await page.getByLabel("Search vault").fill("Login 2499");
  await button("Login 2499").waitFor();
  await button("Clear search").click();
  await page.getByText("Page 1 of 13").waitFor();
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
  await button("Review removal").click();
  await button("Join and remove 1 login").click();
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
  await button("View JSON").click();
  const vaultJson = dialog.getByRole("region", { name: "Vault JSON" });
  await vaultJson.waitFor();
  assert.equal(await vaultJson.getByRole("cell").count(), 200);
  assert.ok(!(await vaultJson.innerHTML()).includes("synthetic"));
  await button("Reveal all on this page").click();
  assert.ok((await vaultJson.textContent()).includes("synthetic"));
  await button("Next page").click();
  await dialog.getByText(/Page 2 of \d{3}/).waitFor();
  assert.ok(!(await vaultJson.innerHTML()).includes("synthetic"));
  await button("Previous page").click();
  assert.equal(await button(/^Hide /, vaultJson).count(), 0);
});
