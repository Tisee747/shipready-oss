# Using ShipReady with AI Coding Assistants

Apps built quickly with AI coding assistants often pass a quick manual click-through while leaving subtle regressions: broken authenticated redirects, silent HTTP `500` API responses, post-load hydration errors, missing form labels, or mobile horizontal overflow.

ShipReady works as a deterministic local verification loop alongside any AI coding assistant without requiring an API key or cloud account.

## Recommended loop

1. **Define 1–3 critical journeys in config** (for example, landing -> login -> create/verify/delete item using dedicated dummy environment variables).
2. **Run ShipReady locally after the assistant edits code:**

```bash
node dist/src/cli/mvp.js scan http://localhost:3000 --config shipready.config.json --out artifacts/shipready
```

3. **Feed `artifacts/shipready/report.json` failures back to the assistant:**
   - Every check includes `id`, `status`, `execution`, `failureReason`, `failedStep`, `httpErrorStatuses`, `axe` rule IDs, and `nextAction`.
   - Because secrets, cookies, raw URLs, selectors, and response bodies are omitted by default, `report.json` is far safer to paste into an AI chat than raw browser devtools dumps.
4. **Rerun the exact same gate** after the fix until exit code `0` (`PASS`) is achieved.

## Safety reminders when pairing with AI tools

- Keep `diagnostics.includeRedactedPaths` set to `false` (default) when sharing reports externally.
- Always use synthetic dummy test accounts (`SHIPREADY_TEST_USER`, `SHIPREADY_TEST_PASSWORD`), never real user data or production credentials.
- Treat a `PASS` gate as verification of the configured local checks only—not proof of authorization correctness, security, or production readiness.
