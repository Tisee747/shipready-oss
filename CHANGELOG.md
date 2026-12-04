# Changelog

All notable changes to ShipReady are documented in this file.

## [0.2.0-alpha.1] — Experimental Alpha

### Added
- `shipready doctor` subcommand for read-only environment, Node 24, Playwright Chromium, and optional peer verification.
- `shipready init [--out <file>]` subcommand to scaffold a safe starter config without overwriting existing files.
- `shipready --version` / `-v` and subcommand `--help` support (`scan --help`, `init --help`, `doctor --help`).
- CRUD journey example (`examples/crud-journey.config.json`) and automated multi-step CRUD + 4xx/5xx + report accessibility tests.
- `scripts/verify-notices.mjs` programmatic lockfile license reconciliation check and `axe-core` self-accessibility check in `scripts/verify-report.mjs`.
- Public onboarding documentation: troubleshooting, AI-assisted workflow guide, maintenance plan, usability feedback issue template, and multi-OS CI for the alpha.

### Fixed
- Refactored generated `report.html` landmarks (`<header>`, `<main>`, `<aside>`, `<footer>` layout) so generated HTML reports pass `axe-core` with zero violations.
- Clamped mobile viewport and link discovery timeouts in `src/mvp/runner.ts` to remaining scan deadline budget.
- Fixed Lighthouse `execution: "PASS"` severity and rationale metadata in `src/mvp/lighthouse-worker.ts` and trimmed `DevToolsActivePort` line endings safely.
- Added POSIX `TMPDIR`/`os.tmpdir()` fallback in `tests/acceptance-hardening.test.mjs` and enforced LF line endings (`newLine: "lf"` + `.gitattributes`) for `#!/usr/bin/env node` CLI entrypoints.

### Core capabilities
- Loopback-only (`localhost`, `127.0.0.1`, `[::1]`) Playwright scanner with sequential rate-limited direct IPv4/IPv6 HTTP client.
- Declarative flows (`navigate`, `fill`, `click`, `assertUrl`, `assertVisible`) with env-sourced credentials, explicit write-path consent, `POST`-`302`-`GET` handling, and iframe isolation.
- Browser health, post-load SPA settle, `axe-core` accessibility, `390px` horizontal overflow, passive HTML security headers, and optional unauthenticated Lighthouse.
- Privacy-by-default offline HTML/JSON reports (`diagnostics.includeRedactedPaths: false` by default; fail-closed conservative local redaction when opted in).
