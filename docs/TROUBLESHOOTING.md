# Troubleshooting ShipReady

## 1. `Playwright Chromium: missing` (Exit 3)

Run the environment check:

```bash
node dist/src/cli/mvp.js doctor
```

If Chromium is missing, install the pinned Playwright Chromium build:

```bash
npx playwright install chromium
```

On Linux (unverified in this alpha, required by Playwright on Debian/Ubuntu hosts), install OS shared libraries as well:

```bash
npx playwright install --with-deps chromium
```

## 2. Scan fails to connect to `http://localhost:<port>`

Check whether your dev server binds exclusively to IPv6 (`::1`) or IPv4 (`127.0.0.1`). ShipReady tries `127.0.0.1` first for `localhost` and falls back to `::1`, or you can target `http://[::1]:<port>` or `http://127.0.0.1:<port>` explicitly. Ensure the server uses plain `http://` (HTTPS is rejected in this loopback alpha).

## 3. `Optional lighthouse/puppeteer-core peer dependencies are not installed` (Exit 3)

Core `shipready` does not install Lighthouse by default. Either disable it in config (`"checks": { "lighthouse": false }`) or install the optional peer packages temporarily:

```bash
npm install --no-save lighthouse puppeteer-core
```

Note that `lighthouse@13.6.0` transitively pulls `sentry@0.49.0` (`FSL-1.1-Apache-2.0`).

## 4. `flow.1` fails with `blocked-write-or-main-frame-origin`

`click` and `fill` steps require **both** consent flags and an exact pathname allowlist for any `POST`/`PUT`/`PATCH`/`DELETE` requests triggered by the flow:

```json
"actions": {
  "allow": true,
  "testEnvironment": true,
  "writePaths": ["/api/login", "/api/items"]
}
```

`writePaths` accepts exact pathnames only (no query strings or `*` wildcards).

## 5. `flow.1` fails with `strict-mode-multiple-matches`

`assertVisible` uses `.first()`, so multiple matches are allowed when asserting visibility. However, `click` and `fill` require an unambiguous selector matching one element. Narrow the selector (for example, `#login-submit` or `form#create button[type=submit]`).

## 6. Page health or flow emits `WARN` or `FAIL` for subresources

ShipReady blocks cross-origin fonts, analytics scripts, and CDN stylesheets so scans stay strictly local. Blocked subresources emit `WARN` (`blockedSubresources` / `blockedRequests`) rather than failing the default gate. If your `gate.failOnWarnings` is `true`, self-host critical local test assets or set `failOnWarnings: false`.

Same-origin `4xx` subresources (such as an intentionally missing optional endpoint) cause Chromium to log a console error, which fails a flow by default unless matched by `ignoreConsole` (downgrading non-`5xx` subresource errors to `WARN`). Same-origin `5xx` responses (`serverErrors`) always `FAIL`.

## 7. Post-load SPA errors are missed or steps time out

- Increase `limits.settleMs` (up to `5000` ms) to wait longer for post-load async fetches or hydration errors.
- Increase `limits.stepMs` (up to `10000` ms) or `limits.durationMs` (up to `120000` ms) if your local dev server compiles pages on first request.

## 8. Path rejected with symlink, traversal, or hard-link error (Exit 2)

`--config` and `--out` must stay inside your current working directory (`process.cwd()`) and cannot traverse symlinks, junctions, or hard-linked files (`nlink > 1`). Run ShipReady from your project root and pass relative paths such as `--out artifacts/shipready`.

## 9. Identifying a discovered `404` without leaking sensitive URLs

By default, `diagnostics.includeRedactedPaths` is `false` and `report.json` omits route strings (`source: "discovered"`, `httpErrorStatuses: [404]`). For local debugging, you may temporarily enable `"diagnostics": { "includeRedactedPaths": true }` to emit conservatively allowlisted `redactedPath` values. **Do not treat conservative redaction as guaranteed anonymity**—review the file before sharing or committing.
