# Maintenance Plan

ShipReady is currently maintained as an experimental solo-maintainer open-source project (`v0.2.0-alpha.1`). This document describes realistic, sustainable maintenance practices for contributors and users.

## Bug triage & issue workflow

- **Reproducible defects:** Bug reports using the bug report template with a minimal redacted config and loopback reproduction steps are prioritized first, especially false positives, false negatives, privacy/redaction bugs, and browser cleanup issues.
- **Usability feedback:** First-run friction, confusing error messages, and onboarding gaps are tracked via the usability feedback issue template.
- **Feature requests:** Proposed checks or flow actions require clear status semantics (`PASS`/`FAIL`/`WARN`/`NOT TESTED`/`ERROR`), privacy boundaries, and reproducible positive/negative local fixtures without paid runtime services.

## Pull requests & verification

Every PR is expected to pass:
- `npm run build` (`tsc --strict`)
- `npm test` (automated unit, integration, journey, and privacy regressions)
- `npm run demo` and `npm run verify:report` (HTML/JSON parity + `axe-core` self-accessibility check)
- `npm run verify:notices` (lockfile license reconciliation)

## Dependency, security, & license hygiene

- Core runtime dependencies are intentionally minimal (`playwright` `Apache-2.0`, `axe-core` `MPL-2.0`). Optional Lighthouse (`lighthouse`, `puppeteer-core`) remains decoupled as optional peer dependencies so core users do not pull `sentry` (`FSL-1.1-Apache-2.0`).
- Dependencies and `npm audit` advisories are reviewed before each release.
- Security reports follow [SECURITY.md](../SECURITY.md). For harassment or abuse on GitHub, see the [Code of Conduct](../CODE_OF_CONDUCT.md) for GitHub’s reporting options. Revisit dedicated confidential conduct intake as the community develops.

## Compatibility & release roadmap

- **Alpha baseline (`v0.2.x`):** Windows 11 + Node `24.x` (`>=24 <25`), trusted HTTP loopback only.
- **Compatibility:** Review [public CI results](https://github.com/Tisee747/shipready-oss/actions) before widening the Node engine range or supported OS list. Node 26 jobs are experimental.
- **Versioning:** Semantic Versioning (`0.x` while CLI/config schemas stabilize). Breaking config or report schema changes bump `schemaVersion` and release notes.
