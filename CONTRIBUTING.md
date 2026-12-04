# Contributing to ShipReady

ShipReady v0.2.0-alpha.1 is an experimental alpha. Windows 11 (`win32/x64`) and Node.js `24.x` are the alpha baseline. See [GitHub Actions](https://github.com/Tisee747/shipready-oss/actions) for results on other environments.

## Local development setup

```bash
npm ci --ignore-scripts
npx playwright install chromium
npm run build
npm test
npm run demo
npm run verify:report
npm run verify:notices
```

## Contribution guidelines

- Propose significant changes in an issue before opening a large pull request.
- Keep changes focused, testable, and documented. Do not add paid runtime dependencies or alter licensing boundaries without discussion.
- For each new check or flow action, document inputs, exact condition, expected output (`PASS` / `FAIL` / `WARN` / `NOT TESTED` / `ERROR`), limitations, and reproducible positive/negative local test fixtures.
- Do not imply that a passing scan certifies security, legal compliance, or production readiness.
- Add automated tests for changes and run `npm run build` and `npm test`. Never claim tests or platforms were verified if they were not actually executed.
- Never submit credentials, customer data, authenticated screenshots, production logs, or third-party secrets.
- Use authorized local fixtures for testing. Avoid scanning targets you do not own or have explicit permission to assess.

See [docs/MVP_USAGE.md](docs/MVP_USAGE.md), [docs/MAINTENANCE.md](docs/MAINTENANCE.md), and our [Code of Conduct](CODE_OF_CONDUCT.md).
