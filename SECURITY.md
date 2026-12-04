# ShipReady Security Policy

## Project status & scope

ShipReady is an experimental alpha CLI (`v0.2.0-alpha.1`). It supports trusted, authorized HTTP loopback applications (`localhost`, `127.0.0.1`, `[::1]`) only. Application-level request mediation, service-worker blocking, and WebSocket interception are **not** OS-level network sandboxing; use trusted local fixtures and test apps only. See [docs/MVP_USAGE.md](docs/MVP_USAGE.md) for exact limits and omissions.

## Reporting a vulnerability

**Do not** open public GitHub Issues or pull requests containing tokens, exploit details, user records, session identifiers, private URLs, or sensitive application data.

Submit software vulnerability reports through [GitHub Private Vulnerability Reporting](https://github.com/Tisee747/shipready-oss/security/advisories/new). Include the affected version, observed impact, and a minimal example using dummy data. Reserve this channel for software vulnerabilities. For harassment or platform abuse, see the [Code of Conduct](CODE_OF_CONDUCT.md).

## Responsible scanning

- Run ShipReady only against applications you own or are explicitly authorized to assess.
- Default limits cap pages (`5`), request attempts (`100`), request rate (`20/s`), and elapsed duration (`60s`). Passive header and cookie checks inspect ordinary HTTP responses and are not penetration tests.
- User-defined login or state-changing flows require explicit consent (`actions.allow: true` and `actions.testEnvironment: true`), an exact `writePaths` allowlist, and dedicated dummy test credentials supplied at runtime via environment variables.
- Authenticated screenshots and traces are disabled, and routes beyond origin are omitted by default (`diagnostics.includeRedactedPaths: false`). Opt-in local path redaction is conservative and does not guarantee anonymity.
- A passing ShipReady report must never be represented as proof of security, compliance, or complete functional coverage.
