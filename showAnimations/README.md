# README animations

## App walkthrough

The [walkthrough](demo.gif) shows a join and Undo in the built-in **Everyday duplicates** vault. [The recorder](record-demo.mjs) uses Playwright to click through the sandboxed desktop app with a temporary profile. It adds the pointer, captions and progress bar to the captured frames. The [still preview](../docs/screenshots/demo-join.png) shows the join diagram for readers who prefer reduced motion.

Run these commands from the repository root after `npm ci`, with a desktop session and FFmpeg on your path.

```sh
npm run build
node showAnimations/record-demo.mjs
```

## Field flow

![Vault Deduplicate flags three potential duplicates by matching usernames and comparing domains, then compares passwords. After URL verification and approval, one login keeps three URLs, two copied fields, three passkey backups and a TOTP backup. Both originals are archived.](field-flow.gif)

**Read [`findDuplicates.ts`](../src/lib/vault/findDuplicates.ts) before changing the detection sequence.** The scanner groups logins by exact, case-sensitive usernames and identical or similar domains. It compares passwords only after forming the groups, so the animation should show “Potential duplicates detected” before “Passwords match.”

Edit the synthetic logins and timings in [field-flow.js](field-flow.js). After `npm ci`, open [field-flow.html](field-flow.html) locally to preview the animation. The preview uses the project logo and Geist font.

The [main README](../README.md) shows the [completed join](field-flow.png) when readers prefer reduced motion. To regenerate both the GIF and the still frame, run this from the repository root with FFmpeg on your path.

```sh
node scripts/dev.mjs showAnimations/render.cjs
```

On NixOS, you can supply FFmpeg for just this command.

```sh
nix-shell -p ffmpeg --run 'node scripts/dev.mjs showAnimations/render.cjs'
```
