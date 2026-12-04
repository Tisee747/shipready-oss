# Third-party dependencies

ShipReady's original source is covered by its [MIT license](LICENSE). npm dependencies retain their own licenses. The lockfile inventory covers **159** total resolved entries: **3** production entries and **156** development/development-optional entries.

## Core runtime dependencies (`npm install --omit=dev` — 3 resolved entries)

Only three runtime packages are installed for the core CLI (`shipready`):

| Package | Pinned version | Role | Declared license |
|---|---|---|---|
| `playwright` | `1.65.0` | Browser automation wrapper | `Apache-2.0` |
| `playwright-core` | `1.65.0` | Transitive Playwright runtime | `Apache-2.0` |
| `axe-core` | `4.14.0` | Automated accessibility checks | `MPL-2.0` |

Core production license subtotal (**3**): `Apache-2.0` (**2**), `MPL-2.0` (**1**).

The ShipReady source and installable tarball contain ShipReady files and dependency declarations. npm obtains packages separately with their upstream notices. Playwright downloads the browser separately.

- Playwright and Playwright Core are copyright Microsoft Corporation. See the pinned [Apache-2.0 license](https://github.com/microsoft/playwright/blob/v1.65.0/LICENSE), [NOTICE](https://github.com/microsoft/playwright/blob/v1.65.0/NOTICE), and the notices in each installed package. The upstream NOTICE credits code derived from Puppeteer.
- axe-core retains its [MPL-2.0 license](https://github.com/dequelabs/axe-core/blob/v4.14.0/LICENSE) and upstream notices. ShipReady loads the unmodified script from the separately installed dependency for local browser evaluation. The [Mozilla FAQ](https://www.mozilla.org/en-US/MPL/2.0/FAQ/) explains file-level source obligations if you distribute covered files.
- Chromium contains third-party components with their own notices. See [Chromium LICENSE](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/LICENSE) and the browser’s `chrome://credits` for the downloaded distribution.

## Optional peer dependencies (Lighthouse integration) and development dependencies (156 resolved entries)

`lighthouse` (`13.6.0`, `Apache-2.0`) and `puppeteer-core` (`25.17.0`, `Apache-2.0`) are declared as **optional peer dependencies** (`peerDependenciesMeta.*.optional = true`) and are also included in `devDependencies` for repository testing. They are **not** installed automatically for core package consumers unless explicitly requested.

Across all **156** `dev`/`devOptional` entries in `package-lock.json` (**117** `dev` + **39** `devOptional`, spanning core dev tooling such as `typescript@7.0.2` plus 20 optional `@typescript/typescript-*` platform binaries, `@types/node@24.19.2`, `chrome-launcher@1.2.3`, and transitive dependencies of `lighthouse`/`puppeteer-core`):

- Permissive OSI licenses (**155**):
  - `MIT`: **102** (`83` dev + `19` devOptional)
  - `Apache-2.0`: **32** (`12` dev + `20` devOptional)
  - `BlueOak-1.0.0`: **7** (`7` dev, via `lighthouse` -> `@isaacs/nonrecursive-glob-match`, `glob`, `graceful-fs`, `lru-cache`, `minimatch`, `minipass`, `path-scurry`)
  - `BSD-3-Clause`: **6** (`6` dev)
  - `ISC`: **4** (`4` dev)
  - `BSD-2-Clause`: **2** (`2` dev)
  - `0BSD`: **1** (`1` dev, `tslib`)
  - `(MIT OR CC0-1.0)`: **1** (`1` dev, `type-fest`)
- Non-OSI source-available license (**1**):
  - `FSL-1.1-Apache-2.0`: **1** (`1` dev, `sentry@0.49.0`, pulled transitively via `lighthouse@13.6.0` -> `@sentry/node` -> `@sentry/bundler-plugins`). It is not installed in core `shipready` consumer installations without Lighthouse.

Lighthouse retains its [Apache-2.0 license](https://github.com/GoogleChrome/lighthouse/blob/v13.6.0/LICENSE). The optional Lighthouse development tree includes `sentry@0.49.0` (copyright Functional Software, Inc. dba Sentry), a source-available component under the [Functional Source License](https://github.com/getsentry/toolkit/blob/cli%400.49.0/LICENSE.md). Its package `LICENSE.md` restricts competing uses and describes the transition to Apache-2.0 after two years.

## Global lockfile totals (all 159 resolved entries)

`MIT`: **102** · `Apache-2.0`: **34** (`2` prod + `32` dev/devOptional) · `BlueOak-1.0.0`: **7** · `BSD-3-Clause`: **6** · `ISC`: **4** · `BSD-2-Clause`: **2** · `MPL-2.0`: **1** (`prod`) · `0BSD`: **1** · `(MIT OR CC0-1.0)`: **1** · `FSL-1.1-Apache-2.0`: **1**. Total = **159**.
