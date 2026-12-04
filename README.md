# ShipReady

A local-first pre-launch release checklist CLI for web applications: repeatable user journeys, browser health, automated accessibility, passive security observations, and redacted offline reports.

> **Status — Experimental Alpha (`v0.2.0-alpha.1`):**
> - **Platform:** Windows 11 (`win32/x64`) and Node.js `24.x` are the alpha baseline. See [GitHub Actions](https://github.com/Tisee747/shipready-oss/actions) for results on other environments.
> - **Supported targets:** Trusted, owner-authorized HTTP loopback apps (`http://localhost`, `http://127.0.0.1`, `http://[::1]`) only.
> - **Distribution:** [GitHub prerelease](https://github.com/Tisee747/shipready-oss/releases/tag/v0.2.0-alpha.1) with source archives and an installable tarball.

## Why ShipReady

Developers shipping web apps—especially solo builders, small teams, and developers working with AI coding assistants—often run ad-hoc checks or rely on single-score audits that miss broken user flows, silent API 500s, post-load hydration errors, or unverified pages.

ShipReady provides:
1. **Journey-first release gates:** Declarative multi-step flows (`navigate`, `fill`, `click`, `assertUrl`, `assertVisible`) with mandatory assertions and environment-sourced test credentials.
2. **Unified baseline checks:** Browser health (HTTP errors, uncaught exceptions, console errors, post-load SPA settle), `axe-core` accessibility, `390px` horizontal overflow, and passive HTTP header/cookie observations on final HTML responses.
3. **Explicit truth semantics:** Every check records `PASS`, `FAIL`, `WARN`, `NOT TESTED`, or `ERROR` alongside engine versions and exact coverage limits. Execution errors or missing required checks make the gate `INDETERMINATE` instead of falsely passing.
4. **Privacy-by-default offline reports:** Self-contained `report.html` (zero scripts, strict CSP) and schema-v2 `report.json` omit routes beyond origin, selectors, credentials, cookies, response bodies, screenshots, and traces by default.

## How ShipReady compares

ShipReady orchestrates established engines (`playwright`, `axe-core`, and optional `lighthouse`) rather than claiming a novel engine. Other open-source tools overlap with parts of this stack:

| Tool | Primary focus | Where ShipReady differs (within verified alpha scope) |
|---|---|---|
| **Playwright Test** | General E2E test framework | Zero-code JSON flow schema + bundled axe, mobile overflow, passive headers, and redacted gate reports |
| **Lighthouse CI** | Performance/SEO/PWA CI budgets | Focuses on stateful login/CRUD journeys and `axe-core` first; Lighthouse is optional and unauthenticated |
| **pa11y / axe CLI** | Automated accessibility scanning | Combines accessibility with multi-step user journeys, runtime console/HTTP health, and release gates |
| **Unlighthouse** | Site-wide Lighthouse crawling | Emphasizes bounded loopback journeys with explicit write-path consent and default-off route redaction |
| **squirrelscan** | Large multi-rule site auditing | Targets small, fast, local release gates (`1–10` pages, `1–5` flows) with zero accounts or hosted services |

## Prerequisites & installation

- **Node.js:** `24.x` (`>=24 <25`)
- **OS:** Windows 11 is the alpha baseline.
- **Browser:** Playwright Chromium (downloaded separately via Playwright).

Unpack the source archive from the [GitHub prerelease](https://github.com/Tisee747/shipready-oss/releases/tag/v0.2.0-alpha.1). In its root, install dependencies and Chromium, then build.

```bash
npm ci --ignore-scripts
npm exec -- playwright install chromium
npm run build
```

Verify your local setup:

```bash
node dist/src/cli/mvp.js doctor
```

### Install the release tarball in another project

Download the tarball and `SHA256SUMS.txt` from the GitHub prerelease, verify its SHA-256, then run these commands in your project.

```bash
npm install --ignore-scripts --omit=dev ./shipready-0.2.0-alpha.1.tgz
npm exec -- playwright install chromium
npm exec -- shipready doctor
```

On Windows, use `Get-FileHash -Algorithm SHA256 ./shipready-0.2.0-alpha.1.tgz` to check the checksum. On Linux or macOS, use `shasum -a 256 ./shipready-0.2.0-alpha.1.tgz` where available.

## Quickstart (self-contained demo)

Run the built-in loopback demo (starts and stops its own local test server using dummy credentials):

```bash
npm run demo
```

Inspect the generated offline reports:
- `artifacts/demo/healthy/report.html` — passing login journey (`Gate: PASS`)
- `artifacts/demo/broken/report.html` — intentionally failing page health, `axe-core` violation, `390px` overflow, and discovered `404` (`Gate: BLOCKED`)

## Scan your own local web app

1. Create a starter configuration in your current working directory:

```bash
node dist/src/cli/mvp.js init
```

2. Run a read-only scan against your running local dev server:

```bash
node dist/src/cli/mvp.js scan http://localhost:3000 --config shipready.config.json --out artifacts/my-app
```

3. Run a critical login or CRUD journey using environment-sourced dummy credentials (never hardcode secrets in config files):

```powershell
# PowerShell example
$env:SHIPREADY_TEST_USER = 'dummy-user@example.test'
$env:SHIPREADY_TEST_PASSWORD = 'DUMMY_TEST_PASSWORD'
node dist/src/cli/mvp.js scan http://127.0.0.1:3000 --config examples/login.config.json
```

```bash
# POSIX shell example
SHIPREADY_TEST_USER='dummy-user@example.test' \
SHIPREADY_TEST_PASSWORD='DUMMY_TEST_PASSWORD' \
node dist/src/cli/mvp.js scan http://127.0.0.1:3000 --config examples/login.config.json
```

See [examples/shipready.config.json](examples/shipready.config.json), [examples/login.config.json](examples/login.config.json), and [examples/crud-journey.config.json](examples/crud-journey.config.json).

## CLI reference & exit codes

```text
shipready scan <url> [--config <json>] [--out <directory>]
shipready init [--out <file>]
shipready doctor
shipready --version
shipready --help
```

| Exit code | Meaning |
|---:|---|
| `0` | Gate `PASS` under configured rules (review any `WARN` or `NOT TESTED` checks). |
| `1` | Gate `BLOCKED` (at least one `FAIL`, or `WARN` when `gate.failOnWarnings: true`). |
| `2` | Invalid CLI arguments, URL, config, environment variable, or output path. No scan ran. |
| `3` | Engine/report failure (`ERROR`) or `INDETERMINATE` gate (e.g., missing Chromium or missing required check). |

If installed via an npm tarball in another project, invoke via `npx shipready ...` or `./node_modules/.bin/shipready ...`.

## What ShipReady checks — and does not check

**Checked within scope:**
- Same-origin navigation, HTTP `4xx`/`5xx` responses, uncaught page exceptions, console errors, and bounded post-load SPA settle (`limits.settleMs`).
- Declarative user journeys (`navigate`, `fill`, `click`, `assertUrl`, `assertVisible`) in isolated non-persistent browser contexts.
- `axe-core` accessibility violations and incomplete rules (evaluated via inspector without modifying app CSP).
- `390px` horizontal document overflow (`1px` tolerance).
- Passive presence of `content-security-policy`, `x-content-type-options`, `referrer-policy`, and `x-frame-options` on the final main-frame HTML document, plus `Set-Cookie` attribute counts across the main-frame response chain.
- Optional unauthenticated Lighthouse (`performance`, `seo`, `best-practices`) when optional peer dependencies (`lighthouse`, `puppeteer-core`) are installed.

**Not checked / explicit limitations:**
- **Loopback HTTP only:** HTTPS, HSTS, mixed content, and external/staging/production URLs are out of scope and rejected.
- **Not an OS network sandbox:** Same-origin HTTP mediation and WebSocket/service-worker blocking operate at the application/Playwright layer. DNS, preconnect, WebRTC/WebTransport, and browser-internal traffic are `NOT VERIFIED`.
- **Not security or launch certification:** Passive header checks are not penetration tests and do not verify authorization, CSRF, billing, backups, or manual accessibility.
- **Opt-in path diagnostics caveat:** `diagnostics.includeRedactedPaths` is `false` by default. Enabling it adds conservative allowlisted `redactedPath` hints for local troubleshooting only and does **not** guarantee anonymity.

## Documentation

**Included in the npm package tarball:**
- [Usage, configuration, and report guide](docs/MVP_USAGE.md)
- Examples: [shipready.config.json](examples/shipready.config.json) · [login.config.json](examples/login.config.json) · [crud-journey.config.json](examples/crud-journey.config.json)
- [Third-party notices](THIRD_PARTY_NOTICES.md) · [License (MIT)](LICENSE)

**Repository documentation (source checkout):**
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Using ShipReady with AI coding assistants](docs/AI_ASSISTED_WORKFLOW.md)
- [Release notes (v0.2.0-alpha.1)](docs/RELEASE_NOTES_v0.2.0-alpha.1.md)
- [Changelog](CHANGELOG.md)
- [Maintenance plan](docs/MAINTENANCE.md)
- [CI workflow](.github/workflows/ci.yml)
- [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md) · [Code of Conduct](CODE_OF_CONDUCT.md)
