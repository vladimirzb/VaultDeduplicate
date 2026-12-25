// From the repository root with FFmpeg on PATH, run node scripts/dev.mjs showAnimations/render.cjs
const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { copyFileSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

async function render() {
  const window = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  await window.loadFile(join(__dirname, "field-flow.html"), { search: "?render" });
  const evaluate = (code) => window.webContents.executeJavaScript(code);
  const { fps, frameCount } = await evaluate("ready.then(() => ({fps, frameCount}))");
  const frame = async (n) => {
    const url = await evaluate(`drawFrame(${n}); canvas.toDataURL()`);
    return Buffer.from(url.split(",")[1], "base64");
  };
  const first = await frame(0);
  assert.ok(first.equals(await frame(frameCount)), "The animation must loop seamlessly");
  assert.ok(!first.equals(await frame(4 * fps)), "Missing duplicate detection frame");

  const dir = mkdtempSync(join(tmpdir(), "field-flow-"));
  try {
    for (let i = 0; i < frameCount; i++) {
      writeFileSync(join(dir, i + ".png"), i === 0 ? first : await frame(i));
    }
    const output = join(dir, "field-flow.gif");
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-framerate",
      String(fps),
      "-i",
      join(dir, "%d.png"),
      "-filter_complex",
      "split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
      "-loop",
      "0",
      output,
    ]);
    copyFileSync(output, join(__dirname, "field-flow.gif"));
    // Show the completed join before the loop resets for readers who prefer reduced motion.
    copyFileSync(join(dir, frameCount - 2 * fps + ".png"), join(__dirname, "field-flow.png"));
    console.log(`Rendered ${frameCount} frames at ${fps} fps to showAnimations/field-flow.gif`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

app
  .whenReady()
  .then(render)
  .then(
    () => app.quit(),
    (error) => {
      console.error(error);
      app.exit(1);
    },
  );
