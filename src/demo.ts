import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startMvpFixture, FAKE_USER, FAKE_PASSWORD } from "./mvp/fixture.js";
import { readConfig, parseConfig } from "./mvp/config.js";
import { runScan } from "./mvp/runner.js";
import { writeReports } from "./mvp/report.js";

const root = realpathSync(process.cwd());
const packageRoot = realpathSync(fileURLToPath(new URL("../..", import.meta.url)));
const exampleConfigPath = fileURLToPath(new URL("../../examples/login.config.json", import.meta.url));
const fixture = await startMvpFixture();
const oldUser = process.env.SHIPREADY_TEST_USER; const oldPassword = process.env.SHIPREADY_TEST_PASSWORD;
try {
  process.env.SHIPREADY_TEST_USER = FAKE_USER; process.env.SHIPREADY_TEST_PASSWORD = FAKE_PASSWORD;
  const good = await runScan(new URL(fixture.origin), readConfig(exampleConfigPath, packageRoot));
  writeReports(good, root, path.join(root, "artifacts/demo/healthy"));
  const bad = await runScan(new URL("/bad", fixture.origin), parseConfig({ discover: true }));
  writeReports(bad, root, path.join(root, "artifacts/demo/broken"));
  process.stdout.write(`Local demo: healthy gate ${good.gate.status}; broken gate ${bad.gate.status}.\nReports: artifacts/demo/healthy/report.html and artifacts/demo/broken/report.html\n`);
  if (good.gate.status !== "PASS" || bad.gate.status !== "BLOCKED") process.exitCode = 1;
} finally {
  await fixture.close();
  if (oldUser === undefined) delete process.env.SHIPREADY_TEST_USER; else process.env.SHIPREADY_TEST_USER = oldUser;
  if (oldPassword === undefined) delete process.env.SHIPREADY_TEST_PASSWORD; else process.env.SHIPREADY_TEST_PASSWORD = oldPassword;
}
