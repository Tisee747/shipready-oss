# ShipReady v0.2.0-alpha.1

> Experimental GitHub alpha for trusted, authorized HTTP loopback apps.

## Summary

ShipReady is a local-first pre-launch release checklist CLI for web applications. It runs declarative user journeys, browser health checks, `axe-core` accessibility, `390px` mobile overflow detection, passive HTTP security observations, and optional Lighthouse audits against local HTTP loopback apps, producing privacy-redacted offline HTML and schema-v2 JSON reports.

## Verified platform & scope

- **Verified environment:** Windows 11 (`win32/x64`), Node.js `v24.18.0` (`>=24 <25`).
- **Compatibility:** See [GitHub Actions](https://github.com/Tisee747/shipready-oss/actions) for environment-specific results. Node 26 is experimental and the declared Node baseline remains 24.x.
- **Target scope:** Trusted, authorized HTTP loopback (`http://localhost`, `http://127.0.0.1`, `http://[::1]`) applications only.

## Highlights

- **Improved onboarding:** `shipready doctor`, `shipready init`, `shipready --version`, `scan --help`, CRUD journey example, and troubleshooting/AI-workflow docs.
- **Accessible self-contained reports:** Generated `report.html` now passes `axe-core` with 0 violations across both desktop (`1280px`) and mobile (`390px`) viewports while preserving strict CSP and zero inline scripts.
- **Hardened CLI & scanner bounds:** LF shebang preservation (`newLine: "lf"` + `.gitattributes`), remaining-deadline clamping on mobile/discovery steps, accurate Lighthouse `WARN`/`PASS` rationale, and POSIX `tmpdir` fallback in tests.
- **Decoupled optional Lighthouse:** `lighthouse` and `puppeteer-core` are optional peer dependencies; core installs pull only `playwright` (`Apache-2.0`) and `axe-core` (`MPL-2.0`).

## Quickstart

Unpack the GitHub source archive. In its root, run `npm ci --ignore-scripts`, `npm exec -- playwright install chromium`, and `npm run demo`. The built-in fixtures exercise a passing journey and a deliberately broken app. See the [README](../README.md) for the tarball quickstart and checksum verification.

## Known limitations

- **Not an OS network sandbox:** Application-level HTTP mediation and WebSocket/service-worker blocking do not isolate DNS, preconnect, WebRTC/WebTransport, or browser-internal traffic.
- **No external/HTTPS scanning:** HTTPS, HSTS, staging, and production targets are rejected in this alpha.
- **Opt-in path redaction caveat:** `diagnostics.includeRedactedPaths` defaults to `false`. Enabling it uses conservative static allowlisting for local debugging only and does not guarantee anonymity.
