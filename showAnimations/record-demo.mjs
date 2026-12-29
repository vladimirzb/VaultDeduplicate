// Run from the repository root after npm run build, with FFmpeg on PATH.
import "../scripts/electronEnvironment.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron as electron } from "playwright-core";

const dir = mkdtempSync(join(tmpdir(), "vault-demo-"));
const fps = 20;
const viewport = { width: 960, height: 680 };

async function record(page) {
  await page.setViewportSize(viewport);
  await page.emulateMedia({ colorScheme: "dark" });
  const button = name => page.getByRole("button", { name, exact: true });
  const radio = name => page.getByRole("radio", { name, exact: true });
  const destination = page.getByRole("checkbox", { name: /checked this destination/ });
  const group = page.locator('[data-slot="accordion-trigger"]').first();
  const shots = [];
  let caption;

  // Record settled UI states. Cursor timing stays independent of machine speed.
  async function click(target, seconds, nextCaption) {
    if (nextCaption) caption = nextCaption;
    await target.waitFor();
    await page.mouse.move(1, 1);
    await page.waitForTimeout(300);
    assert.equal(await page.getByRole("button", { name: /^Hide (all|password|TOTP|passkey|notes)/i }).count(), 0);
    const box = await target.boundingBox();
    const image = await page.screenshot({ animations: "disabled" });
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2 + Math.min(7, box.height / 4);
    shots.push({ image, caption, x, y, frames: Math.round(seconds * fps) });
    await target.click();
  }

  await button("Try the demo vault").click();
  await button("Unlock vault").click();
  await button("Duplicates").click();
  await button("Duplicates 1").waitFor();
  await page.getByRole("checkbox", { name: "Only differences" }).click();
  await group.click();
  await click(button("Join"), 2, ["Compare", "The passwords match. The two TOTP keys differ."]);
  await click(radio("Keep Demo main login"), 1.15, ["Select", "Keep the main login and join the other two."]);
  await click(radio("Join Demo same-domain login"), 0.75);
  await click(radio("Join Demo protected login"), 0.75);
  await click(button("Review join"), 1.25);
  await click(destination, 1.3, ["Verify", "Check the website and copy Key 1 to the main login."]);
  await click(page.getByRole("combobox", { name: "TOTP for Demo same-domain login" }), 0.85);
  await click(page.getByRole("option", { name: "Use as active TOTP" }), 1);
  await click(button("Review Demo protected login"), 1.45);
  await click(destination, 1.15, ["Verify", "Add the second website. Leave Key 2 and the passkey in place."]);
  await click(button("Review changes"), 1.4);
  const preview = page.getByRole("region", { name: "Join preview" });
  await preview.locator("svg.mermaid").waitFor();
  await click(button("Archive Demo same-domain login"), 1.55, ["Review", "Archive one login. The protected login stays active."]);
  await preview.locator(".edge-pattern-dotted .marker").first().waitFor();
  await preview.getByText("Stays active", { exact: true }).waitFor();
  await click(button("Join and archive 1 login"), 2.45);
  await button("Archived 1").waitFor();
  await click(button("All items 5"), 1, ["Result", "All five items are still here. One is archived."]);
  await page.getByRole("row", { name: /Demo same-domain login.*Archived/ }).waitFor();
  await click(button("Undo"), 2.1);
  await button("Archived 0").waitFor();
  await click(button("Duplicates 1"), 0.85, ["Undo", "One click restores the original logins."]);
  await click(group, 0.8);
  await button("Join").waitFor();
  return shots;
}

// Draw the pointer and captions outside the app's React tree.
async function animate({ image, x, y, start, frames, caption, elapsed, total }) {
  const screen = new Image();
  screen.src = "data:image/png;base64," + image;
  await screen.decode();
  const canvas = document.createElement("canvas");
  const width = canvas.width = screen.width;
  const height = canvas.height = screen.height + 60;
  const ctx = canvas.getContext("2d");
  const cursor = new Path2D("M0 0 L1 23 L7 17 L12 27 L17 24.5 L12 15 L21 15 Z");
  const output = [];
  const travel = Math.min(13, Math.round(6 + Math.hypot(x - start.x, y - start.y) / 80));
  for (let i = 0; i < frames; i++) {
    ctx.drawImage(screen, 0, 0);
    ctx.fillStyle = "#0b1e33";
    ctx.fillRect(0, screen.height, width, 60);
    ctx.fillStyle = "#304961";
    ctx.fillRect(0, screen.height, width, 3);
    ctx.fillRect(121, height - 39, 1, 21);
    ctx.fillStyle = "#84d3ff";
    ctx.fillRect(0, screen.height, width * (elapsed + i + 1) / total, 3);
    ctx.font = '650 18px "Geist Variable", sans-serif';
    ctx.fillText(caption[0], 24, height - 22);
    ctx.fillStyle = "#eff6ff";
    ctx.font = '500 18px "Geist Variable", sans-serif';
    ctx.fillText(caption[1], 142, height - 22);

    const t = Math.max(0, Math.min(1, 1 - (frames - i - 5) / travel));
    const progress = (1 - Math.cos(Math.PI * t)) / 2;
    ctx.save();
    ctx.translate(start.x + (x - start.x) * progress, start.y + (y - start.y) * progress);
    const pulse = i - (frames - 5);
    if (pulse >= 0) {
      ctx.beginPath();
      ctx.arc(0, 0, 7 + pulse * 4, 0, 2 * Math.PI);
      ctx.lineWidth = 3;
      ctx.strokeStyle = `rgba(120,213,255,${1 - pulse / 5})`;
      ctx.stroke();
    }
    if (pulse === 0 || pulse === 1) ctx.scale(0.83, 0.83);
    ctx.lineJoin = "round";
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#081221";
    ctx.stroke(cursor);
    ctx.fillStyle = "#ffffff";
    ctx.fill(cursor);
    ctx.restore();
    output.push(canvas.toDataURL().split(",")[1]);
  }
  return output;
}

let app;
try {
  app = await electron.launch({
    executablePath: (await import("electron")).default,
    args: [`--user-data-dir=${join(dir, "profile")}`, "."],
    chromiumSandbox: true,
  });
  const page = await app.firstWindow();
  const shots = await record(page);
  const total = shots.reduce((sum, shot) => sum + shot.frames, 0);
  let elapsed = 0;
  let start = shots.at(-1);
  for (const shot of shots) {
    const frames = await page.evaluate(animate, {
      ...shot, image: shot.image.toString("base64"), start: { x: start.x, y: start.y }, elapsed, total,
    });
    for (const frame of frames) writeFileSync(join(dir, elapsed++ + ".png"), Buffer.from(frame, "base64"));
    start = shot;
  }
  const ffmpeg = (...args) => execFileSync("ffmpeg", [
    "-loglevel", "error", "-framerate", String(fps), "-i", join(dir, "%d.png"), ...args,
  ]);
  const palette = join(dir, "palette.png");
  ffmpeg("-vf", "palettegen", palette);
  ffmpeg("-i", palette, "-lavfi", "paletteuse=dither=none:diff_mode=rectangle", "-loop", "0", join(dir, "demo.gif"));
  copyFileSync(join(dir, "demo.gif"), "showAnimations/demo.gif");
  writeFileSync("docs/screenshots/demo-join.png", shots.findLast(shot => shot.caption[0] === "Review").image);
  console.log(`Recorded ${elapsed} frames at ${fps} fps.`);
} finally {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
}
