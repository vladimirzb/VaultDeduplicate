# Vault Deduplicate

Vault Deduplicate is an Electron, React and TypeScript desktop app for reviewing duplicate logins in encrypted Bitwarden exports. See [the developer guide](docs/development.md) for architecture, join rules and security limits.

## Code and architecture

- Keep native operations in `electron/`, vault logic in `src/lib/vault/` and React views in `src/pages/` and `src/components/`.
- Expose only the specific desktop operations the UI needs through `electron/desktopBridge.cts`. The build compiles this sandboxed preload to CommonJS.
- Prefer simple code, descriptive names and existing dependencies. Add abstractions or dependencies only when they solve a concrete problem.
- Use comments to explain decisions that would be hard to infer from the code.

## Readability

- Use names that make each value’s role clear, such as `keptLogin`, `sourceLogin` and `approvedAction`.
- Return early for invalid or missing input. Drop the `else` after a return. When both branches matter, put the positive case first. Keep ternaries simple and never nest them.
- Name decisions before rendering JSX. Keep display labels and warnings near the choices they describe. Format sensitive values only after checking visibility.
- Keep related logic together. Split functions by responsibility. Avoid adding helpers or moving code solely to meet a line limit.
- Limit functions to four parameters and 80 lines in TypeScript or 150 in TSX. ESLint skips blank lines and comments when counting function lines.
- Name meaningful limits and protocol values in vault and desktop logic. Handle promise failures before intentionally discarding a result with `void`.
- Run `npm run lint` from the repository root after editing application code. Fix warnings at the source. Preserve the [ESLint checks](eslint.config.js) and leave `src/components/ui/` out of readability refactors.

## Security and privacy

- Keep the Electron sandbox and context isolation enabled. Keep Node integration disabled in the renderer.
- Keep vault processing local. Do not add network requests or weaken the restrictions in `electron/windowSecurity.ts`.
- Never log passwords, TOTP keys or decrypted vault contents. Use only the built-in demo or synthetic data for tests and screenshots.
- Preserve the original export. Apply joins to the working copy and save encrypted exports to new files.

## UI and verification

- Use shadcn/ui as the project's standard UI library. Reuse the components in `src/components/ui/` and preserve keyboard access, accessible labels and light and dark themes.
- Keep screens focused on the current decision. Use one clear title, remove repeated labels and empty sections, and put secondary details behind an accessible disclosure. Follow the [compact review layout](docs/development.md#compact-review-layout).
- Keep security warnings and consequences visible beside the choices they affect, including skipped transfers and reasons a login stays active. Never hide critical information in tooltips or rely on color alone. Preserve masking, independent approvals and explicit confirmation for destructive actions.
- During audits, do not flag shadcn/ui as overengineering because of a component's size, built-in variants or single caller. Explain the trade-offs before removing or replacing a shared component.
- Run `npm test` after changing application logic and `npm run build` before finishing code changes. Run both from the repository root.
- Verify UI changes in the native app with `npm run dev`. Choose **Try the demo vault** → **Unlock vault**. For join changes, check the preview, protected logins and Undo.
- Capture README screenshots from the built-in demo with sensitive values masked. Save PNGs in `docs/screenshots/` and use relative links with descriptive alt text.

## Git and releases

- Only commit, push or bump the application version when the user explicitly requests it.
