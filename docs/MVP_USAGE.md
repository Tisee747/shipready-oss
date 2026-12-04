# ShipReady usage and configuration

Current build is **`v0.2.0-alpha.1` (experimental alpha)**. Windows 11 (`win32/x64`) and Node.js `24.x` are the alpha baseline. See [GitHub Actions](https://github.com/Tisee747/shipready-oss/actions) for results on other environments. Accepts authorized HTTP loopback targets (`localhost`, `127.0.0.1`, `[::1]`) only. There is no hosted service, account, mandatory telemetry, or runtime LLM API.

## Install and run

```bash
npm ci --ignore-scripts
npx playwright install chromium
npm run build
node dist/src/cli/mvp.js doctor
npm run demo
```

`npm run demo` starts a temporary localhost fixture using dummy credentials. It writes a passing login example to `artifacts/demo/healthy/` and intentionally failing browser, accessibility, overflow, and broken-link examples to `artifacts/demo/broken/`. Each directory contains offline `report.html` and `report.json`. The broken demo's gate is expected to be `BLOCKED`; `npm run demo` exits `0` only when both expected outcomes occur.

To scan your own local web app:

```bash
node dist/src/cli/mvp.js init --out shipready.config.json
node dist/src/cli/mvp.js scan http://127.0.0.1:3000 --config shipready.config.json --out artifacts/my-app
```

The default scan output directory is `artifacts/shipready/`. `--out` for `scan` accepts a **directory**; `--out` for `init` accepts a **file**. Config and output paths are confined to the invocation working directory, rejecting traversal, symlinks, junctions, and hard links. Schema v2 is used for all reports.

### Optional Lighthouse peer dependencies

`lighthouse` and `puppeteer-core` are declared as **optional peer dependencies** (`peerDependenciesMeta.*.optional = true`). Core consumer installations do not install Lighthouse's dependency tree (`node_modules/sentry` under `FSL-1.1-Apache-2.0` is only pulled when Lighthouse is installed). Enabling `checks.lighthouse: true` without those optional peer packages returns `ERROR` (exit `3`) with installation instructions:

```bash
npm install --no-save lighthouse puppeteer-core
```

Chromium is downloaded separately via Playwright (`npx playwright install chromium`) and is never silently downloaded at scan time.

## Config contract

Config must be strict JSON, at most 64 KiB. Unknown fields, wrong types, invalid limits, and unsupported actions are rejected with exit `2` before scanning. Defaults:

```json
{
  "pages": [],
  "discover": false,
  "checks": { "axe": true, "mobile": true, "lighthouse": false },
  "limits": { "pages": 5, "requests": 100, "durationMs": 60000, "stepMs": 3000, "requestsPerSecond": 20, "settleMs": 250 },
  "flows": [],
  "actions": { "allow": false, "testEnvironment": false, "writePaths": [] },
  "ignoreConsole": [],
  "gate": { "required": [], "failOnWarnings": false },
  "diagnostics": { "includeRedactedPaths": false }
}
```

An empty `pages` list checks the CLI URL. Otherwise `pages` supplies paths on the target origin. Paths must start with one `/`; absolute URLs, `//`, and backslashes are refused. Optional discovery (`discover: true`) inspects at most 100 anchors on each visited page, adding same-origin paths until `limits.pages` is reached. Do not enable discovery on applications whose `GET` links mutate state.

| Limit | Default | Allowed range |
|---|---:|---:|
| Pages | 5 | 1–10 |
| Request attempts | 100 | 1–500 |
| Scan duration | 60,000 ms | 1,000–120,000 ms |
| Step/request timeout | 3,000 ms | 100–10,000 ms |
| HTTP requests per second | 20 | 1–50 |
| Post-load SPA settle (`settleMs`) | 250 ms | 0–5,000 ms |
| Flows / steps per flow | — | 5 / 30 |

HTTP dispatch is sequential. Bodies are capped at 2 MiB compressed and decompressed; write bodies at 64 KiB. Exhausting a budget yields `ERROR` (exit `3`), never a passing scan. Lighthouse uses remaining time and request budget in a separate process (capped at 60 seconds).

`ignoreConsole` accepts up to 20 literal substrings (max 100 chars each). Matching console errors are counted as `ignoredConsoleErrors` and turn `page.N.health` or `flow.N` into `WARN` without hiding coverage or exposing message text. Uncaught `pageerror` exceptions are never ignored.

### Privacy-preserving route diagnostics

When `diagnostics.includeRedactedPaths` is `false` (the default), no route paths appear in reports (`target.routesIncluded: false`). Checks still report `source` (`configured` vs `discovered`), `httpErrorStatuses`, and sanitized `failureReasons`.

Setting `diagnostics.includeRedactedPaths: true` adds a `redactedPath` field to `page.N.health` results with:
- Query strings and fragments stripped.
- Configured env secrets scrubbed (exact, case-insensitive substring, URL-encoded, base64).
- Percent-encoded segments, non-lowercase slugs, segments after identifier/token parent nouns (`/users/<id>`, `/reset/<token>`), and any segment outside a bounded allowlist of generic route nouns replaced with `[REDACTED]`.

These hints are for **local troubleshooting only** and do **not** guarantee complete anonymity. Review any report generated with `includeRedactedPaths: true` before sharing or committing.

## Declarative flows

See [examples/login.config.json](../examples/login.config.json) and [examples/crud-journey.config.json](../examples/crud-journey.config.json). Provide runtime credentials via environment variables—never put literal passwords or tokens in config files:

```powershell
$env:SHIPREADY_TEST_USER = 'your-dummy-test-user'
$env:SHIPREADY_TEST_PASSWORD = 'your-dummy-test-password'
node dist/src/cli/mvp.js scan http://127.0.0.1:3000 --config examples/login.config.json
```

Every flow must start with `navigate` and include at least one `assertUrl` or `assertVisible`. Steps execute in order, stop at the first failure, and do not retry. Reports reference configuration order (`flow.1`, step 5) and sanitized error classifications (`failureReason`) rather than exposing selectors, values, or routes.

| Action | Fields | Meaning |
|---|---|---|
| `navigate` | `path` | Navigate to a same-origin path; fail on HTTP status `>= 400`. |
| `click` | `selector` | Click a Playwright locator; explicit action consent required. |
| `fill` | `selector`, `env` | Fill from a nonempty runtime env var (max 4,096 chars). |
| `assertUrl` | `path` | Wait for the exact expected URL, including query/hash. |
| `assertVisible` | `selector` | Wait for a matching visible element (`.first()`). |

`click` and `fill` require both `actions.allow: true` and `actions.testEnvironment: true`. Non-GET/HEAD requests are permitted **only inside flows**, only for `POST`/`PUT`/`PATCH`/`DELETE`, and only to exact pathnames listed in `actions.writePaths`. Blocked external subresources inside a flow emit `WARN` (`blockedSubresources`), while blocked writes, blocked main-frame redirects, uncaught page exceptions, same-origin HTTP `5xx` server errors, or unexpected console errors `FAIL` the flow. Because browsers log failed `4xx` subresource requests as console errors, a `4xx` subresource inside a flow `FAIL`s by default unless matched by `ignoreConsole` (which downgrades non-`5xx` `4xx` subresource errors to `WARN`, whereas `5xx` `serverErrors` always `FAIL`).

## Interpreting HTML and JSON reports

Every check in `report.json` and `report.html` includes `id`, `engine`, `version`, `status`, `execution`, `severity`, `severityRationale`, `expected`, `observed`, `nextAction`, and `durationMs`.

- **`PASS`**: The defined condition ran (`execution: "PASS"`) and met its assertion.
- **`FAIL`**: The defined condition ran (`execution: "PASS"`) and failed. Blocks the gate.
- **`WARN`**: Contextual observation (e.g., missing security header on loopback HTTP, `390px` horizontal overflow, blocked external subresource, Lighthouse score `< 100`). Allows the default gate; blocks if `gate.failOnWarnings: true`.
- **`NOT TESTED`**: Check disabled or skipped due to an earlier prerequisite failure (`execution: "NOT TESTED"`). Blocks if the check is required.
- **`ERROR`**: Tool, timeout, budget, or browser cleanup failure (`execution: "ERROR"`). Always yields `INDETERMINATE` (exit `3`).

Page check IDs follow plan order (`page.1.health`, `.security`, `.axe`, `.mobile`); flows use `flow.1`..`flow.N`. Additional IDs include `scope`, `browser.cleanup`, and `lighthouse`.

| Exit | Gate / Condition |
|---:|---|
| `0` | `gate.status === "PASS"` |
| `1` | `gate.status === "BLOCKED"` |
| `2` | Invalid CLI input, URL, config, env variable, or path |
| `3` | `gate.status === "INDETERMINATE"` or any `ERROR` |

Reports write with mode `0o600` on POSIX (Windows NTFS ignores POSIX mode bits and relies on directory ACLs). Browser temp/profile directories can remain under your configured `TEMP` directory after forced worker termination; treat browser temp/cache directories as sensitive.

## What is actually checked and network boundaries

- **Loopback HTTP mediation:** Connects directly to `127.0.0.1` or `::1` (`localhost` tries `127.0.0.1` then falls back to `::1`) with the target `Host` header. Origins include the port. WebSockets and service workers are blocked. Main-frame document redirects are validated before replay (max 10); cross-origin and subresource redirects are blocked.
- **Not an OS sandbox:** Browser flags and Playwright routing are best-effort application controls, not OS-level network isolation. DNS, preconnect, WebRTC/WebTransport, and browser-internal traffic are `NOT VERIFIED`. Never scan untrusted or external sites.
- **No launch certification:** Automated checks never verify business logic, authorization, payments, backups, deployment, or manual accessibility.
