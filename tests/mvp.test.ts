import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, linkSync, existsSync } from "node:fs";
import path from "node:path";
import { startMvpFixture, FAKE_USER, FAKE_PASSWORD, FAKE_SESSION } from "../src/mvp/fixture.js";
import { parseConfig, targetUrl, readConfig, type Config } from "../src/mvp/config.js";
import { runScan } from "../src/mvp/runner.js";
import { escapeHtml, exitCode, finishReport, redactPathSegments, renderHtml, writeReports, type Report, type Check } from "../src/mvp/report.js";
import { checkLighthouse } from "../src/mvp/lighthouse.js";
import { Network } from "../src/mvp/network.js";

const root = realpathSync(process.cwd());
const outputs = path.join(root, ".tmp", `mvp-${process.pid}`);
let fixture: Awaited<ReturnType<typeof startMvpFixture>>;
before(async () => { mkdirSync(outputs, { recursive: true }); fixture = await startMvpFixture(); process.env.SHIPREADY_TEST_USER = FAKE_USER; process.env.SHIPREADY_TEST_PASSWORD = FAKE_PASSWORD; });
after(async () => { await fixture?.close(); rmSync(outputs, { recursive: true, force: true }); });
const config = (input: unknown = {}) => parseConfig(input);
const scan = (route = "/", input: unknown = {}) => runScan(new URL(route, fixture.origin), config(input));
const check = (report: Report, id: string) => { const found = report.checks.find((c) => c.id === id); assert.ok(found, id); return found; };
export const loginConfig = (): Config => config({ checks: { axe: false, mobile: false }, actions: { allow: true, testEnvironment: true, writePaths: ["/api/login"] }, flows: [{ steps: [
  { action: "navigate", path: "/login" }, { action: "fill", selector: "#username", env: "SHIPREADY_TEST_USER" }, { action: "fill", selector: "#password", env: "SHIPREADY_TEST_PASSWORD" }, { action: "click", selector: "button" }, { action: "assertUrl", path: "/dashboard" }, { action: "assertVisible", selector: "#dashboard" },
] }] });

test("strict config rejects malformed, assertionless, unauthorized and excessive plans", () => {
  for (const input of [{ extra: true }, { pages: ["//example.invalid/"] }, { pages: ["/\\example.invalid/"] }, { limits: { requests: 501 } }, { limits: { durationMs: 0 } }, { flows: [{ steps: [{ action: "navigate", path: "/" }] }] }, { flows: [{ steps: [{ action: "navigate", path: "/" }, { action: "click", selector: "button" }, { action: "assertVisible", selector: "h1" }] }] }, { actions: { writePaths: ["/login?x=1"] } }, { checks: { axe: "true" } }]) assert.throws(() => config(input));
  for (const url of ["https://127.0.0.1", "http://example.invalid", "http://user:secret@localhost", "file:///etc/passwd"]) assert.throws(() => targetUrl(url));
});
test("healthy page runs axe/mobile, records versions and explicit omitted coverage", async () => {
  const report = await scan();
  assert.equal(check(report, "page.1.health").status, "PASS");
  assert.equal(check(report, "page.1.axe").status, "PASS");
  assert.equal(check(report, "page.1.mobile").status, "PASS");
  assert.equal(check(report, "lighthouse").status, "NOT TESTED");
  assert.equal(check(report, "flows").status, "NOT TESTED");
  assert.equal(check(report, "browser.cleanup").status, "PASS");
  assert.equal(report.gate.status, "PASS"); assert.equal(exitCode(report), 0);
  for (const c of report.checks) { assert.ok(c.version); assert.ok(c.nextAction); }
});
test("seeded browser, accessibility, overflow and broken-navigation failures survive normalization", async () => {
  const report = await scan("/bad", { discover: true });
  assert.equal(check(report, "page.1.health").status, "FAIL");
  assert.equal(check(report, "page.1.axe").status, "FAIL");
  assert.ok(JSON.stringify(check(report, "page.1.axe").observed).includes("button-name"));
  assert.equal(check(report, "page.1.mobile").status, "WARN");
  assert.equal(check(report, "page.2.health").status, "FAIL");
  assert.equal(report.gate.status, "BLOCKED"); assert.equal(exitCode(report), 1);
  for (const marker of ["SR003_CONSOLE_SECRET_7831", "SR003_EXCEPTION_SECRET_7831", "/bad"]) assert.equal(JSON.stringify(report).includes(marker), false);
});
test("live scripts and same-origin redirects work through the bounded HTTP client", async () => {
  const report = await scan("/assets", { pages: ["/assets", "/redirect"], checks: { axe: false, mobile: false } });
  assert.equal(check(report, "page.1.health").status, "PASS");
  assert.equal(check(report, "page.2.health").status, "PASS");
  assert.ok(fixture.counts.get("GET /app.js"));
  const redirects = await scan("/redirect", { checks: { axe: false, mobile: false }, flows: [{ steps: [{ action: "navigate", path: "/redirect" }, { action: "assertUrl", path: "/about" }] }] });
  assert.equal(check(redirects, "flow.1").status, "PASS");
  const missing = await scan("/redirect-missing", { checks: { axe: false, mobile: false } });
  assert.equal(check(missing, "page.1.health").status, "FAIL");
});
test("env-backed login carries an HttpOnly session to a dashboard; reports omit runtime data", async () => {
  const report = await runScan(new URL(`${fixture.origin}/?token=SR003_QUERY_SECRET_7831`), loginConfig());
  assert.equal(check(report, "flow.1").status, "PASS", JSON.stringify(check(report, "flow.1")));
  assert.equal((check(report, "flow.1").observed as any).assertionsPassed, 2);
  assert.ok((check(report, "scope").observed as any).cookies.count > 0);
  assert.equal(report.coverage.flowsExecuted, 1);
  const serialized = JSON.stringify(report) + renderHtml(report);
  for (const marker of [FAKE_USER, FAKE_PASSWORD, FAKE_SESSION, "SR003_QUERY_SECRET_7831", "#password", "/dashboard", "fixture-session"]) assert.equal(serialized.includes(marker), false, marker);
});
test("negative flow assertion reports the exact failed step and blocks the gate", async () => {
  const input = loginConfig(); input.flows[0].steps[4].path = "/never-here"; input.limits.stepMs = 800;
  const report = await runScan(new URL(fixture.origin), input);
  assert.equal(check(report, "flow.1").status, "FAIL");
  assert.equal((check(report, "flow.1").observed as any).failedStep, 5);
  assert.equal(report.gate.status, "BLOCKED");
});
test("writes without the exact configured endpoint are blocked before dispatch", async () => {
  const count = fixture.counts.get("POST /api/login") ?? 0;
  const input = loginConfig(); input.actions.writePaths = []; input.limits.stepMs = 300;
  const report = await runScan(new URL(fixture.origin), input);
  assert.equal(check(report, "flow.1").status, "FAIL");
  assert.equal(fixture.counts.get("POST /api/login") ?? 0, count);
});
test("WebSockets are never connected to a localhost upgrade server", async () => {
  const before = fixture.upgrades();
  const report = await scan("/socket", { checks: { axe: false, mobile: false } });
  assert.equal((check(report, "scope").observed as any).blockedWebSockets, 1);
  assert.equal(fixture.upgrades(), before);
  assert.equal(report.coverage.networkIsolation, "NOT VERIFIED");
});
test("cross-origin redirects never contact a second local origin", async () => {
  let hits = 0; const sink = createServer((_req, res) => { hits += 1; res.end(); });
  await new Promise<void>((resolve) => sink.listen(0, "127.0.0.1", resolve));
  try {
    const address = sink.address(); assert.ok(address && typeof address !== "string");
    const report = await scan(`/cross-redirect?to=${encodeURIComponent(`http://127.0.0.1:${address.port}/sentinel`)}`, { checks: { axe: false, mobile: false } });
    assert.equal(hits, 0); assert.ok((check(report, "scope").observed as any).blockedOrigin > 0);
    assert.equal(check(report, "page.1.health").status, "FAIL");
    const chain = await scan(`/redirect-chain?to=${encodeURIComponent(`http://127.0.0.1:${address.port}/sentinel`)}`, { checks: { axe: false, mobile: false } });
    assert.equal(hits, 0); assert.equal(check(chain, "page.1.health").status, "FAIL");
  } finally { await new Promise<void>((resolve) => sink.close(() => resolve())); }
});
test("request caps, oversized responses and timeouts produce visible ERROR with cleanup", async () => {
  for (const [route, input] of [["/assets", { limits: { requests: 1 } }], ["/huge", {}], ["/slow", { limits: { stepMs: 200, durationMs: 1500 } }]] as const) {
    const report = await scan(route, { ...input, checks: { axe: false, mobile: false } });
    assert.equal(exitCode(report), 3, route); assert.equal(check(report, "browser.cleanup").status, "PASS");
    assert.equal(report.gate.status, "INDETERMINATE");
    assert.ok(Number(report.coverage.requests) <= (input as any).limits?.requests || !(input as any).limits?.requests);
  }
});
test("gzip is decoded within the response bound", async () => {
  const report = await scan("/gzip", { checks: { axe: false, mobile: false } });
  assert.equal(check(report, "page.1.health").status, "PASS");
});
test("non-HTML leaves required browser-content checks untested rather than passing", async () => {
  const report = await scan("/json");
  assert.equal(check(report, "page.1.axe").status, "NOT TESTED");
  assert.equal(check(report, "page.1.mobile").status, "NOT TESTED");
  assert.equal(report.gate.status, "INDETERMINATE");
  assert.equal(JSON.stringify(report).includes("SR003_JSON_SECRET_7831"), false);
});
test("ignored console errors retain an explicit count without retaining message text", async () => {
  const report = await scan("/console", { checks: { axe: false, mobile: false }, ignoreConsole: ["SR003_IGNORED_SECRET_7831"] });
  assert.equal(check(report, "page.1.health").status, "WARN");
  assert.equal((check(report, "page.1.health").observed as any).ignoredConsoleErrors, 1);
  assert.equal(JSON.stringify(report).includes("SR003_IGNORED_SECRET_7831"), false);
});
test("an env input equal to a status word cannot change gate or exit semantics", () => {
  const input = loginConfig(); const previous = process.env.SHIPREADY_TEST_PASSWORD; process.env.SHIPREADY_TEST_PASSWORD = "BLOCKED";
  try {
    const failing: Check = { id: "flow.1", engine: "playwright", status: "FAIL", execution: "PASS", expected: "Assertion passes", observed: "BLOCKED", nextAction: "Retry", durationMs: 1, severity: "high", severityRationale: "Assertion failed" };
    const report = finishReport({ target: new URL(fixture.origin), config: input, checks: [failing], required: ["flow.1"], started: Date.now(), chromiumVersion: null, coverage: {} });
    assert.equal(report.gate.status, "BLOCKED"); assert.equal(exitCode(report), 1);
    assert.equal(report.checks[0].observed, "[REDACTED]");
  } finally { process.env.SHIPREADY_TEST_PASSWORD = previous; }
});
test("HTTP dispatch respects sequential concurrency and configured request rate", async () => {
  const input = config({ limits: { requestsPerSecond: 5 } });
  const network = new Network(new URL(fixture.origin), input, Date.now() + 4000);
  const times: number[] = [];
  try {
    await Promise.all([1, 2, 3].map(() => network.fetch(new URL(fixture.origin)).then(() => { times.push(Date.now()); })));
    assert.equal(network.stats.dispatched, 3);
    assert.ok(times[2] - times[0] >= 350);
  } finally { network.stop(); }
});
test("a stalled renderer is bounded by the deadline and its process is cleaned up", async () => {
  const started = Date.now();
  const report = await scan("/spin", { checks: { axe: false, mobile: false }, limits: { stepMs: 200, durationMs: 1000 } });
  assert.notEqual(report.gate.status, "PASS");
  assert.equal(check(report, "browser.cleanup").status, "PASS");
  assert.ok(Date.now() - started < 15_000);
});
test("missing required checks and warning gates never return positive release gates", async () => {
  const missing = await scan("/", { checks: { axe: false, mobile: false }, gate: { required: ["lighthouse"] } });
  assert.equal(missing.gate.status, "INDETERMINATE"); assert.equal(exitCode(missing), 3);
  const warnings = await scan("/", { checks: { axe: false, mobile: false }, gate: { failOnWarnings: true } });
  assert.equal(warnings.gate.status, "BLOCKED"); assert.equal(exitCode(warnings), 1);
});
test("report HTML escapes evidence and agrees with JSON statuses and gate", async () => {
  const report = await scan("/", { checks: { axe: false, mobile: false } });
  report.checks[0].nextAction = '<script>alert("unsafe")</script>';
  const out = path.join(outputs, "report"); writeReports(report, root, out);
  const stored: Report = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"));
  const html = readFileSync(path.join(out, "report.html"), "utf8");
  assert.ok(html.includes(`Gate: ${stored.gate.status}`));
  for (const c of stored.checks) assert.ok(html.includes(`>${c.status}</span>`));
  assert.equal(html.includes('<script>alert("unsafe")</script>'), false); assert.ok(html.includes("&lt;script&gt;"));
  assert.equal(escapeHtml("<&\"'"), "&lt;&amp;&quot;&#39;");
  assert.throws(() => writeReports(report, root, path.join(root, "..", "outside")));
  const hardDirectory = path.join(outputs, "hardlink"); mkdirSync(hardDirectory);
  const hardTarget = path.join(hardDirectory, "report.json"); const original = path.join(outputs, "original.json"); writeFileSync(original, "unchanged"); linkSync(original, hardTarget);
  assert.throws(() => writeReports(report, root, hardDirectory), /hard-linked/);
  assert.equal(readFileSync(original, "utf8"), "unchanged");
});
test("config and report paths reject project-local junctions before following them", (t) => {
  const link = path.join(outputs, "junction");
  try { symlinkSync(outputs, link, "junction"); } catch { t.skip("Junction creation unavailable"); return; }
  try { assert.throws(() => readConfig(path.join(link, "config.json"))); } finally { unlinkSync(link); }
});
test("optional Lighthouse executes actual measurements on the local fixture", async () => {
  const report = await scan("/", { checks: { axe: false, mobile: false, lighthouse: true }, limits: { durationMs: 60_000 } });
  const lighthouse = check(report, "lighthouse");
  assert.equal(lighthouse.execution, "PASS", JSON.stringify(lighthouse));
  assert.equal(lighthouse.severityRationale.includes("Execution failure"), false);
  assert.equal(lighthouse.severity, lighthouse.status === "WARN" ? "context" : "none");
  for (const id of ["performance", "seo", "best-practices"]) assert.equal(typeof (lighthouse.observed as any).categories[id].score, "number");
});
test("Lighthouse respects redirect scope and has a bounded worker termination path", async () => {
  const workerTemp = path.join(outputs, "lighthouse-temp");
  mkdirSync(workerTemp);
  const tempKeys = ["TEMP", "TMP", "TMPDIR"] as const;
  const originalTemp = tempKeys.map((key) => process.env[key]);
  let hits = 0; const sink = createServer((_req, res) => { hits += 1; res.end(); });
  await new Promise<void>((resolve) => sink.listen(0, "127.0.0.1", resolve));
  try {
    for (const key of tempKeys) process.env[key] = workerTemp;
    const address = sink.address(); assert.ok(address && typeof address !== "string");
    const input = config({ checks: { axe: false, mobile: false }, limits: { stepMs: 500 } });
    const result = await checkLighthouse(new URL(`/cross-redirect?to=${encodeURIComponent(`http://127.0.0.1:${address.port}/sentinel`)}`, fixture.origin), input, 30, 10_000);
    assert.equal(hits, 0); assert.equal(result.status, "ERROR");
    const started = Date.now(); const timeout = await checkLighthouse(new URL("/slow", fixture.origin), input, 30, 1200);
    assert.equal(timeout.status, "ERROR"); assert.ok(Date.now() - started < 7000);
    assert.deepEqual(readdirSync(workerTemp), [], "Lighthouse left temporary browser data after worker shutdown");
  } finally {
    tempKeys.forEach((key, index) => {
      const original = originalTemp[index];
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    });
    await new Promise<void>((resolve) => sink.close(() => resolve()));
  }
});
test("CLI validates config/env before scanning and produces offline report pair", async () => {
  const cli = path.join(root, "dist/src/cli/mvp.js");
  const run = (args: string[], env = process.env) => new Promise<{ code: number | null; text: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd: root, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let text = ""; child.stdout.on("data", (chunk) => { text += chunk; }); child.stderr.on("data", (chunk) => { text += chunk; });
    child.once("error", reject); child.once("close", (code) => resolve({ code, text }));
  });
  assert.equal((await run(["--help"])).code, 0);
  assert.equal((await run(["scan", "http://example.invalid/private?secret=SR003_INPUT_SECRET"])).code, 2);
  const out = path.join(outputs, "cli"); const cf = path.join(outputs, "config.json"); writeFileSync(cf, JSON.stringify({ checks: { axe: false, mobile: false } }));
  assert.equal((await run(["scan", fixture.origin, "--config", cf, "--out", out])).code, 0);
  assert.ok(readFileSync(path.join(out, "report.html"), "utf8").includes("ShipReady release checklist"));
  writeFileSync(cf, JSON.stringify(loginConfig()));
  const requestsBefore = fixture.counts.get("GET /") ?? 0;
  const envFailure = await run(["scan", fixture.origin, "--config", cf, "--out", path.join(outputs, "missing-env")], { ...process.env, SHIPREADY_TEST_PASSWORD: "" });
  assert.equal(envFailure.code, 2); assert.equal(existsSync(path.join(outputs, "missing-env")), false);
  assert.equal(fixture.counts.get("GET /") ?? 0, requestsBefore);
  const missing = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: path.join(outputs, "absent-browser") };
  const failure = await run(["scan", fixture.origin, "--out", path.join(outputs, "engine-error")], missing);
  assert.equal(failure.code, 3); assert.equal(failure.text.includes("SR003_INPUT_SECRET"), false);
});

test("symlinked or junctioned CLI entrypoints still execute runCli", async (t) => {
  const linkDir = path.join(outputs, "cli-junction");
  try { symlinkSync(path.join(root, "dist/src/cli"), linkDir, "junction"); } catch { t.skip("Junction creation unavailable"); return; }
  const runViaLink = (file: string, args: string[]) => new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(linkDir, file), ...args], { cwd: root, env: process.env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = ""; let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject); child.once("close", (code) => resolve({ code, stdout, stderr }));
  });
  try {
    const ver = await runViaLink("mvp.js", ["--version"]);
    assert.equal(ver.code, 0);
    assert.match(ver.stdout, /^shipready 0\.\d+\.\d+/);
    const help = await runViaLink("mvp.js", ["--help"]);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /ShipReady/);
    const invalid = await runViaLink("mvp.js", ["scan", "http://example.invalid"]);
    assert.equal(invalid.code, 2);
    assert.match(invalid.stderr, /Error:/);
    if (existsSync(path.join(root, "dist/src/cli/main.js"))) {
      const legacyHelp = await runViaLink("main.js", ["--help"]);
      assert.equal(legacyHelp.code, 0);
      assert.match(legacyHelp.stdout, /ShipReady/);
    }
  } finally {
    unlinkSync(linkDir);
  }
});

test("realistic localhost patterns: external assets, 302 headers, iframes, POST-302-GET, multi-match, SPA settle & diagnostics", async () => {
  const htmlDoc = (body: string, head = "", script = "") =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Realistic Probe</title>${head}</head><body><main>${body}</main>${script}</body></html>`;
  const app = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const setSec = () => {
      res.setHeader("Content-Security-Policy", "default-src 'self' 'unsafe-inline'");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("X-Frame-Options", "DENY");
    };
    if (url.pathname === "/ext-page") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(htmlDoc('<h1>External Asset</h1><button id="go">Go</button>', '<link rel="stylesheet" href="http://example.invalid/fonts.css">', '<script>document.querySelector("#go").onclick=()=>{location.href="/ext-dash";};</script>'));
      return;
    }
    if (url.pathname === "/ext-dash") { setSec(); res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(htmlDoc('<h1 id="dash">Dashboard</h1>')); return; }
    if (url.pathname === "/redir-no-hdrs") { res.writeHead(302, { Location: "/secure-dest" }); res.end(); return; }
    if (url.pathname === "/secure-dest") { setSec(); res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(htmlDoc("<h1>Secure</h1>")); return; }
    if (url.pathname === "/redir-with-hdrs") { setSec(); res.writeHead(302, { Location: "/insecure-dest" }); res.end(); return; }
    if (url.pathname === "/insecure-dest") { res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(htmlDoc("<h1>Insecure</h1>")); return; }
    if (url.pathname === "/with-iframe") { setSec(); res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(htmlDoc('<h1>Host</h1><iframe title="data" src="/iframe-data.json"></iframe>')); return; }
    if (url.pathname === "/iframe-data.json") { res.setHeader("Content-Type", "application/json"); res.end('{"ok":true}'); return; }
    if (url.pathname === "/form-post") { setSec(); res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(htmlDoc('<h1>Post</h1><form method="POST" action="/form-submit"><button type="submit">Submit</button></form>')); return; }
    if (url.pathname === "/form-submit" && req.method === "POST") { res.writeHead(302, { Location: "/form-done" }); res.end(); return; }
    if (url.pathname === "/form-done") { setSec(); res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(htmlDoc('<h1 id="done">Done</h1>')); return; }
    if (url.pathname === "/other") { setSec(); res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(htmlDoc('<h1 id="other">Other</h1>')); return; }
    if (url.pathname === "/multi-list") { setSec(); res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(htmlDoc('<h1>Items</h1><ul id="list"><li>One</li><li>Two</li></ul>')); return; }
    if (url.pathname === "/api500-page") { setSec(); res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(htmlDoc('<h1 id="ok">Hi</h1>', "", '<script>console.error("FLOW_CONSOLE_ERR");fetch("/api/boom500");</script>')); return; }
    if (url.pathname === "/api/boom500") { res.statusCode = 500; res.setHeader("Content-Type", "application/json"); res.end('{"err":true}'); return; }
    if (url.pathname === "/spa-hydrate") { setSec(); res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(htmlDoc("<h1>SPA</h1>", "", '<script>setTimeout(()=>{fetch("/api/boom500");throw new Error("SPA_POST_LOAD_ERR");},80);</script>')); return; }
    if (url.pathname === "/discover-root") { setSec(); res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(htmlDoc('<h1>Root</h1><a href="/missing-link">Missing</a>')); return; }
    if (url.pathname.startsWith("/users/")) { setSec(); res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(htmlDoc("<h1>Profile</h1>")); return; }
    if (url.pathname === "/favicon.ico") { res.statusCode = 204; res.end(); return; }
    setSec(); res.statusCode = 404; res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(htmlDoc("<h1>Missing</h1>"));
  });
  await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
  try {
    const addr = app.address(); assert.ok(addr && typeof addr !== "string");
    const origin = `http://127.0.0.1:${addr.port}`;

    // external stylesheet produces WARN (not FAIL) on page health and passing flow
    const extPage = await runScan(new URL("/ext-page", origin), config({ checks: { axe: false, mobile: false } }));
    assert.equal(check(extPage, "page.1.health").status, "WARN", JSON.stringify(check(extPage, "page.1.health")));
    assert.equal((check(extPage, "page.1.health").observed as any).consoleErrors, 0);
    assert.equal((check(extPage, "page.1.health").observed as any).blockedRequests, 1);
    assert.equal(extPage.gate.status, "PASS");

    const extFlow = await runScan(new URL("/ext-dash", origin), config({
      checks: { axe: false, mobile: false },
      actions: { allow: true, testEnvironment: true, writePaths: [] },
      flows: [{ steps: [
        { action: "navigate", path: "/ext-page" },
        { action: "click", selector: "#go" },
        { action: "assertUrl", path: "/ext-dash" },
        { action: "assertVisible", selector: "#dash" },
      ] }],
    }));
    assert.equal(check(extFlow, "flow.1").status, "WARN", JSON.stringify(check(extFlow, "flow.1")));
    assert.equal((check(extFlow, "flow.1").observed as any).blockedSubresources, 1);
    assert.equal((check(extFlow, "flow.1").observed as any).scopeBlocked, false);
    assert.equal(extFlow.gate.status, "PASS");

    // security headers checked on final main-frame document
    const rNoHdr = await runScan(new URL("/redir-no-hdrs", origin), config({ checks: { axe: false, mobile: false } }));
    assert.equal(check(rNoHdr, "page.1.security").status, "PASS");
    const rWithHdr = await runScan(new URL("/redir-with-hdrs", origin), config({ checks: { axe: false, mobile: false } }));
    assert.equal(check(rWithHdr, "page.1.security").status, "WARN");
    assert.equal((check(rWithHdr, "page.1.security").observed as any).missingHeaders.length, 4);

    // non-HTML iframe does not hijack axe/mobile (axe runs; non-HTML frame emits incomplete rule WARN, gate stays PASS)
    const iframeScan = await runScan(new URL("/with-iframe", origin), config({ checks: { axe: true, mobile: true } }));
    assert.equal(check(iframeScan, "page.1.health").status, "PASS");
    assert.equal(check(iframeScan, "page.1.axe").execution, "PASS");
    assert.equal(check(iframeScan, "page.1.axe").status, "WARN");
    assert.deepEqual((check(iframeScan, "page.1.axe").observed as any).violations, []);
    assert.equal(check(iframeScan, "page.1.mobile").status, "PASS");
    assert.equal(iframeScan.gate.status, "PASS");

    // POST -> 302 -> subsequent navigate succeeds cleanly
    const postFlow = await runScan(new URL("/other", origin), config({
      checks: { axe: false, mobile: false },
      limits: { stepMs: 1500 },
      actions: { allow: true, testEnvironment: true, writePaths: ["/form-submit"] },
      flows: [{ steps: [
        { action: "navigate", path: "/form-post" },
        { action: "click", selector: "button" },
        { action: "assertUrl", path: "/form-done" },
        { action: "navigate", path: "/other" },
        { action: "assertVisible", selector: "#other" },
      ] }],
    }));
    assert.equal(check(postFlow, "flow.1").status, "PASS", JSON.stringify(check(postFlow, "flow.1")));

    // multi-match assertVisible passes; strict click failure gives sanitized reason
    const multiOk = await runScan(new URL("/multi-list", origin), config({
      checks: { axe: false, mobile: false },
      flows: [{ steps: [{ action: "navigate", path: "/multi-list" }, { action: "assertVisible", selector: "#list li" }] }],
    }));
    assert.equal(check(multiOk, "flow.1").status, "PASS");
    const multiClickFail = await runScan(new URL("/multi-list", origin), config({
      checks: { axe: false, mobile: false },
      limits: { stepMs: 1000 },
      actions: { allow: true, testEnvironment: true, writePaths: [] },
      flows: [{ steps: [{ action: "navigate", path: "/multi-list" }, { action: "click", selector: "#list li" }, { action: "assertVisible", selector: "#list" }] }],
    }));
    assert.equal(check(multiClickFail, "flow.1").status, "FAIL");
    assert.equal((check(multiClickFail, "flow.1").observed as any).failureReason, "strict-mode-multiple-matches");

    // flow catches 500 + console.error; page health catches SPA post-load hydration error
    const flow500 = await runScan(new URL("/api500-page", origin), config({
      checks: { axe: false, mobile: false },
      flows: [{ steps: [{ action: "navigate", path: "/api500-page" }, { action: "assertVisible", selector: "#ok" }] }],
    }));
    assert.equal(check(flow500, "flow.1").status, "FAIL");
    assert.equal((check(flow500, "flow.1").observed as any).serverErrors, 1);
    assert.ok((check(flow500, "flow.1").observed as any).consoleErrors >= 1);

    const spa = await runScan(new URL("/spa-hydrate", origin), config({ checks: { axe: false, mobile: false }, limits: { settleMs: 400 } }));
    assert.equal(check(spa, "page.1.health").status, "FAIL");
    assert.equal((check(spa, "page.1.health").observed as any).exceptions, 1);
    assert.equal((check(spa, "page.1.health").observed as any).httpErrors, 1);
    assert.equal(JSON.stringify(spa).includes("SPA_POST_LOAD_ERR"), false);

    // safe default diagnostics, privacy-preserving path redaction, distinct .pass vs .neutral HTML badge
    const disc = await runScan(new URL("/discover-root", origin), config({ discover: true, checks: { axe: false, mobile: false } }));
    assert.equal(disc.target.routesIncluded, false);
    assert.equal((check(disc, "page.1.health").observed as any).source, "configured");
    assert.equal((check(disc, "page.2.health").observed as any).source, "discovered");
    assert.deepEqual((check(disc, "page.2.health").observed as any).httpErrorStatuses, [404]);
    assert.ok((check(disc, "page.2.health").observed as any).failureReasons.includes("document-http-404"));
    assert.match(check(disc, "page.2.health").nextAction, /discovered page 2/);
    assert.equal("redactedPath" in (check(disc, "page.2.health").observed as any), false);
    assert.equal(JSON.stringify(disc).includes("/missing-link"), false);
    const html = renderHtml(disc);
    assert.ok(html.includes('<span class="status pass">PASS</span>'));
    assert.ok(html.includes('<span class="status neutral">NOT TESTED</span>'));
    assert.equal(html.includes("Local diagnostics only"), false);

    const redScan = await runScan(new URL("/users/alice@example.com/550e8400-e29b-41d4-a716-446655440000/12345/deadbeef99/AbCd1234Xy?token=QUERY_SECRET#FRAG_SECRET", origin), config({ checks: { axe: false, mobile: false }, diagnostics: { includeRedactedPaths: true } }));
    assert.equal(redScan.target.routesIncluded, true);
    assert.equal((check(redScan, "page.1.health").observed as any).redactedPath, "/users/[REDACTED]/[REDACTED]/[REDACTED]/[REDACTED]/[REDACTED]");
    for (const secret of ["alice@example.com", "550e8400-e29b-41d4-a716-446655440000", "12345", "deadbeef99", "AbCd1234Xy", "QUERY_SECRET", "FRAG_SECRET"]) {
      assert.equal(JSON.stringify(redScan).includes(secret), false, secret);
    }
    assert.equal(redactPathSegments("/accessibility"), "/accessibility");
    assert.equal(redactPathSegments("/broken-login"), "/[REDACTED]");
  } finally {
    app.closeAllConnections();
    await new Promise<void>((resolve) => app.close(() => resolve()));
  }
});

test("IPv6 [::1] targets and localhost fallback to IPv6-only loopback servers succeed", async (t) => {
  const ipv6 = createServer((_req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>IPv6</title></head><body><h1>IPv6 OK</h1></body></html>');
  });
  try {
    await new Promise<void>((resolve, reject) => { ipv6.once("error", reject); ipv6.listen(0, "::1", resolve); });
  } catch {
    t.skip("IPv6 ::1 loopback bind unavailable");
    return;
  }
  try {
    const addr = ipv6.address(); assert.ok(addr && typeof addr !== "string");
    const explicit = await runScan(new URL(`http://[::1]:${addr.port}/`), config({ checks: { axe: false, mobile: false } }));
    assert.equal(check(explicit, "page.1.health").status, "PASS");
    assert.equal(explicit.gate.status, "PASS");
    const fallback = await runScan(new URL(`http://localhost:${addr.port}/`), config({ checks: { axe: false, mobile: false } }));
    assert.equal(check(fallback, "page.1.health").status, "PASS");
    assert.equal(fallback.gate.status, "PASS");
  } finally {
    ipv6.closeAllConnections();
    await new Promise<void>((resolve) => ipv6.close(() => resolve()));
  }
});

test("readConfig rejects hard-linked config files", () => {
  const srcConfig = path.join(outputs, "orig-config.json");
  const hardConfig = path.join(outputs, "hard-config.json");
  writeFileSync(srcConfig, JSON.stringify({ checks: { axe: false, mobile: false } }));
  linkSync(srcConfig, hardConfig);
  assert.throws(() => readConfig(hardConfig, root), /hard links|valid JSON/);
});

test("conservative redactPathSegments and optional route diagnostics privacy regressions", async () => {
  // Usernames (including nonnumeric/allowlisted words after user-identifier parents and unallowlisted single segments)
  assert.equal(redactPathSegments("/users/alice"), "/users/[REDACTED]");
  assert.equal(redactPathSegments("/users/admin"), "/users/[REDACTED]");
  assert.equal(redactPathSegments("/profile/johndoe"), "/profile/[REDACTED]");
  assert.equal(redactPathSegments("/alice"), "/[REDACTED]");
  assert.equal(redactPathSegments("/@alice"), "/[REDACTED]");
  assert.equal(redactPathSegments("/u/admin"), "/[REDACTED]/[REDACTED]");
  assert.equal(redactPathSegments("/users/alice/settings"), "/users/[REDACTED]/settings");

  // Alphabetic tokens and entire remaining path after token parents
  assert.equal(redactPathSegments("/reset/secrettoken"), "/reset/[REDACTED]");
  assert.equal(redactPathSegments("/reset/password/alphatokenonly"), "/reset/[REDACTED]/[REDACTED]");
  assert.equal(redactPathSegments("/reset-password/mysecretword"), "/reset-password/[REDACTED]");
  assert.equal(redactPathSegments("/verify/confirmcodeword"), "/verify/[REDACTED]");
  assert.equal(redactPathSegments("/invite/privatecode"), "/invite/[REDACTED]");
  assert.equal(redactPathSegments("/secrettoken"), "/[REDACTED]");
  assert.equal(redactPathSegments("/magic-link/dashboard/settings"), "/[REDACTED]/[REDACTED]/[REDACTED]");

  // Percent-encoded sensitive values and encoded segments
  assert.equal(redactPathSegments("/users/alice%40example.com"), "/users/[REDACTED]");
  assert.equal(redactPathSegments("/reset/%73%65%63%72%65%74"), "/reset/[REDACTED]");
  assert.equal(redactPathSegments("/profile/john%20doe"), "/profile/[REDACTED]");
  assert.equal(redactPathSegments("/%6c%6f%67%69%6e"), "/[REDACTED]");
  assert.equal(redactPathSegments("/%72%65%73%65%74/dashboard"), "/[REDACTED]/[REDACTED]");
  assert.equal(redactPathSegments("/users/bad%ZZencoding"), "/users/[REDACTED]");

  // Email addresses, UUIDs, numeric/hex IDs, and query strings / fragments
  assert.equal(redactPathSegments("/users/alice@example.com"), "/users/[REDACTED]");
  assert.equal(redactPathSegments("/alice@example.com"), "/[REDACTED]");
  assert.equal(redactPathSegments("/projects/550e8400-e29b-41d4-a716-446655440000"), "/projects/[REDACTED]");
  assert.equal(redactPathSegments("/orders/12345"), "/orders/[REDACTED]");
  assert.equal(redactPathSegments("/items/deadbeef99"), "/items/[REDACTED]");
  assert.equal(redactPathSegments("/login?token=QUERY_SECRET&user=alice#access_token=FRAG_SECRET"), "/login");
  assert.equal(redactPathSegments("/users/alice?session=QUERY_SECRET#hash_secret"), "/users/[REDACTED]");

  // Environment-sourced secrets (exact, case-insensitive substring, base64, percent-encoded)
  assert.equal(redactPathSegments("/dashboard", new Set(["dashboard"])), "/[REDACTED]");
  assert.equal(redactPathSegments("/prefixMyEnvSecretTail", new Set(["myenvsecret"])), "/[REDACTED]");
  assert.equal(redactPathSegments(`/${Buffer.from("EnvSecretValue").toString("base64")}`, new Set(["EnvSecretValue"])), "/[REDACTED]");
  assert.equal(redactPathSegments("/%64%61%73%68%62%6f%61%72%64", new Set(["dashboard"])), "/[REDACTED]");

  // Positive static allowlist vs conservative redaction of unknown slugs
  for (const safe of ["/", "/login", "/dashboard", "/accessibility", "/api/status", "/settings"]) {
    assert.equal(redactPathSegments(safe), safe);
  }
  assert.equal(redactPathSegments("/private-client-slug"), "/[REDACTED]");

  // End-to-end default-off vs opt-in local diagnostics check (JSON + HTML)
  const previousSecret = process.env.SHIPREADY_PRIVACY_SECRET;
  process.env.SHIPREADY_PRIVACY_SECRET = "dashboard";
  const privacyApp = createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (pathname === "/favicon.ico") { res.statusCode = 204; res.end(); return; }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Privacy Probe</title></head><body><main><h1 id="ok">OK</h1><input id="tok" aria-label="Token"></main></body></html>');
  });
  await new Promise<void>((resolve) => privacyApp.listen(0, "127.0.0.1", resolve));
  try {
    const addr = privacyApp.address(); assert.ok(addr && typeof addr !== "string");
    const origin = `http://127.0.0.1:${addr.port}`;
    const pages = [
      "/login",
      "/users/alice",
      "/reset/secrettoken",
      "/users/alice%40example.com?token=QUERY_LEAK#FRAG_LEAK",
      "/dashboard",
    ];
    const flows = [{
      steps: [
        { action: "navigate", path: "/login" },
        { action: "fill", selector: "#tok", env: "SHIPREADY_PRIVACY_SECRET" },
        { action: "assertVisible", selector: "#ok" },
      ],
    }];

    const defaultReport = await runScan(new URL("/login", origin), config({
      pages,
      flows,
      checks: { axe: false, mobile: false },
      actions: { allow: true, testEnvironment: true, writePaths: [] },
      diagnostics: { includeRedactedPaths: false },
    }));
    assert.equal(defaultReport.target.routesIncluded, false);
    for (let i = 1; i <= pages.length; i += 1) {
      assert.equal("redactedPath" in (check(defaultReport, `page.${i}.health`).observed as Record<string, unknown>), false);
    }
    const defaultHtml = renderHtml(defaultReport);
    assert.equal(defaultHtml.includes("Local diagnostics only"), false);
    for (const leaked of ["alice", "secrettoken", "QUERY_LEAK", "FRAG_LEAK", "dashboard"]) {
      assert.equal((JSON.stringify(defaultReport) + defaultHtml).includes(leaked), false, leaked);
    }

    const optInReport = await runScan(new URL("/login", origin), config({
      pages,
      flows,
      checks: { axe: false, mobile: false },
      actions: { allow: true, testEnvironment: true, writePaths: [] },
      diagnostics: { includeRedactedPaths: true },
    }));
    assert.equal(optInReport.target.routesIncluded, true);
    assert.deepEqual(
      pages.map((_, idx) => (check(optInReport, `page.${idx + 1}.health`).observed as any).redactedPath),
      ["/login", "/users/[REDACTED]", "/reset/[REDACTED]", "/users/[REDACTED]", "/[REDACTED]"],
    );
    const optInHtml = renderHtml(optInReport);
    assert.ok(optInHtml.includes("Local diagnostics only"));
    assert.ok(optInHtml.includes("does not guarantee complete anonymity"));
    for (const leaked of ["alice", "secrettoken", "QUERY_LEAK", "FRAG_LEAK", "dashboard"]) {
      assert.equal((JSON.stringify(optInReport) + optInHtml).includes(leaked), false, leaked);
    }
  } finally {
    if (previousSecret === undefined) delete process.env.SHIPREADY_PRIVACY_SECRET;
    else process.env.SHIPREADY_PRIVACY_SECRET = previousSecret;
    privacyApp.closeAllConnections();
    await new Promise<void>((resolve) => privacyApp.close(() => resolve()));
  }
});

test("CRUD-style form journey (create, verify, delete), broken CRUD 500, and 4xx vs 5xx flow behavior", async () => {
  const crudUser = "CRUD_DUMMY_USER_9012";
  const crudPass = "CRUD_DUMMY_PASS_9012";
  const crudItem = "CRUD_DUMMY_ITEM_9012";
  const crudSession = "CRUD_SESSION_SECRET_9012";
  process.env.SHIPREADY_CRUD_USER = crudUser;
  process.env.SHIPREADY_CRUD_PASS = crudPass;
  process.env.SHIPREADY_CRUD_ITEM = crudItem;

  const items: string[] = [];
  const crudApp = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    res.setHeader("Content-Security-Policy", "default-src 'self' 'unsafe-inline'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    const htmlPage = (body: string, script = "", status = 200) => {
      res.statusCode = status;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>CRUD App</title></head><body><main>${body}</main>${script}</body></html>`);
    };
    const signedIn = req.headers.cookie?.includes(`crud_sid=${crudSession}`) ?? false;
    const readJson = async (): Promise<Record<string, unknown>> => {
      let body = "";
      for await (const chunk of req) body += chunk;
      return JSON.parse(body || "{}") as Record<string, unknown>;
    };

    if (url.pathname === "/") { htmlPage('<h1>Welcome</h1><a href="/login">Login</a>'); return; }
    if (url.pathname === "/login" && req.method === "GET") {
      htmlPage(
        '<h1>Login</h1><form id="f"><label for="u">User</label><input id="u"><label for="p">Pass</label><input id="p" type="password"><button id="submit" type="submit">Go</button></form>',
        '<script>document.querySelector("#f").onsubmit=async e=>{e.preventDefault();const r=await fetch("/api/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({u:document.querySelector("#u").value,p:document.querySelector("#p").value})});if(r.ok)location.href="/items";};</script>',
      );
      return;
    }
    if (url.pathname === "/api/login" && req.method === "POST") {
      const body = await readJson();
      if (body.u === crudUser && body.p === crudPass) {
        res.setHeader("Set-Cookie", `crud_sid=${crudSession}; Path=/; HttpOnly; SameSite=Lax`);
        res.setHeader("Content-Type", "application/json");
        res.end('{"ok":true}');
      } else {
        res.statusCode = 401;
        res.end('{"ok":false}');
      }
      return;
    }
    if (url.pathname === "/items" && req.method === "GET") {
      if (!signedIn) { res.writeHead(302, { Location: "/login" }); res.end(); return; }
      const listHtml = items.length ? `<ul id="items">${items.map((item) => `<li class="item-row">${escapeHtml(item)}</li>`).join("")}</ul>` : '<p id="empty-state">No items</p>';
      htmlPage(
        `<h1>Items</h1><form id="create"><label for="title">Title</label><input id="title"><button id="add" type="submit">Add</button></form>${listHtml}<button id="del" type="button">Delete</button>`,
        '<script>document.querySelector("#create").onsubmit=async e=>{e.preventDefault();const r=await fetch("/api/items",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({title:document.querySelector("#title").value})});if(r.ok)location.href="/items";};document.querySelector("#del").onclick=async()=>{const r=await fetch("/api/items/delete",{method:"POST"});if(r.ok)location.href="/items";};</script>',
      );
      return;
    }
    if (url.pathname === "/api/items" && req.method === "POST") {
      if (!signedIn) { res.statusCode = 401; res.end(); return; }
      const body = await readJson();
      items.push(String(body.title ?? ""));
      res.setHeader("Content-Type", "application/json");
      res.end('{"created":true}');
      return;
    }
    if (url.pathname === "/api/items/delete" && req.method === "POST") {
      if (!signedIn) { res.statusCode = 401; res.end(); return; }
      items.length = 0;
      res.setHeader("Content-Type", "application/json");
      res.end('{"deleted":true}');
      return;
    }
    if (url.pathname === "/items-broken" && req.method === "GET") {
      htmlPage(
        '<h1>Broken Create</h1><form id="bc"><label for="t">Title</label><input id="t"><button id="save" type="submit">Save</button></form><p id="err-note">Ready</p>',
        '<script>document.querySelector("#bc").onsubmit=async e=>{e.preventDefault();await fetch("/api/items-broken",{method:"POST",headers:{"content-type":"application/json"},body:"{}"});};</script>',
      );
      return;
    }
    if (url.pathname === "/api/items-broken" && req.method === "POST") {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.end('{"error":"db_down"}');
      return;
    }
    if (url.pathname === "/flow-404") {
      htmlPage('<h1 id="ok404">Loaded</h1>', '<script>fetch("/api/missing-404");</script>');
      return;
    }
    if (url.pathname === "/favicon.ico") { res.statusCode = 204; res.end(); return; }
    htmlPage("<h1>Missing</h1>", "", 404);
  });
  await new Promise<void>((resolve) => crudApp.listen(0, "127.0.0.1", resolve));
  try {
    const addr = crudApp.address(); assert.ok(addr && typeof addr !== "string");
    const origin = `http://127.0.0.1:${addr.port}`;

    // Healthy CRUD journey: login -> create item -> assert visible -> delete item -> assert empty state
    const okCrud = await runScan(new URL("/", origin), config({
      checks: { axe: true, mobile: true },
      actions: { allow: true, testEnvironment: true, writePaths: ["/api/login", "/api/items", "/api/items/delete"] },
      flows: [{
        steps: [
          { action: "navigate", path: "/login" },
          { action: "fill", selector: "#u", env: "SHIPREADY_CRUD_USER" },
          { action: "fill", selector: "#p", env: "SHIPREADY_CRUD_PASS" },
          { action: "click", selector: "#submit" },
          { action: "assertUrl", path: "/items" },
          { action: "assertVisible", selector: "#empty-state" },
          { action: "fill", selector: "#title", env: "SHIPREADY_CRUD_ITEM" },
          { action: "click", selector: "#add" },
          { action: "assertVisible", selector: ".item-row" },
          { action: "click", selector: "#del" },
          { action: "assertVisible", selector: "#empty-state" },
        ],
      }],
    }));
    assert.equal(check(okCrud, "flow.1").status, "PASS", JSON.stringify(check(okCrud, "flow.1")));
    assert.equal(okCrud.gate.status, "PASS");
    const okSerialized = JSON.stringify(okCrud) + renderHtml(okCrud);
    for (const secret of [crudUser, crudPass, crudItem, crudSession]) {
      assert.equal(okSerialized.includes(secret), false, secret);
    }

    // Broken CRUD POST returning HTTP 500 blocks gate even when assertion selector remains visible and ignoreConsole matches "500"
    const brokenCrud = await runScan(new URL("/", origin), config({
      checks: { axe: false, mobile: false },
      ignoreConsole: ["500"],
      actions: { allow: true, testEnvironment: true, writePaths: ["/api/items-broken"] },
      flows: [{
        steps: [
          { action: "navigate", path: "/items-broken" },
          { action: "fill", selector: "#t", env: "SHIPREADY_CRUD_ITEM" },
          { action: "click", selector: "#save" },
          { action: "assertVisible", selector: "#err-note" },
        ],
      }],
    }));
    assert.equal(check(brokenCrud, "flow.1").status, "FAIL");
    assert.equal((check(brokenCrud, "flow.1").observed as any).serverErrors, 1);
    assert.equal(brokenCrud.gate.status, "BLOCKED");

    // Unignored 404 subresource in flow triggers browser console error -> FAIL by default;
    // matching ignoreConsole downgrades non-5xx 404 subresource to WARN (PASS default, BLOCKED with failOnWarnings)
    const flow404Default = await runScan(new URL("/", origin), config({
      checks: { axe: false, mobile: false },
      flows: [{ steps: [{ action: "navigate", path: "/flow-404" }, { action: "assertVisible", selector: "#ok404" }] }],
    }));
    assert.equal(check(flow404Default, "flow.1").status, "FAIL");
    assert.equal((check(flow404Default, "flow.1").observed as any).httpErrors, 1);
    assert.deepEqual((check(flow404Default, "flow.1").observed as any).httpErrorStatuses, [404]);
    assert.equal((check(flow404Default, "flow.1").observed as any).serverErrors, 0);
    assert.ok((check(flow404Default, "flow.1").observed as any).consoleErrors >= 1);
    assert.equal(flow404Default.gate.status, "BLOCKED");

    const flow404Ignored = await runScan(new URL("/", origin), config({
      checks: { axe: false, mobile: false },
      ignoreConsole: ["404"],
      flows: [{ steps: [{ action: "navigate", path: "/flow-404" }, { action: "assertVisible", selector: "#ok404" }] }],
    }));
    assert.equal(check(flow404Ignored, "flow.1").status, "WARN");
    assert.ok((check(flow404Ignored, "flow.1").observed as any).ignoredConsoleErrors >= 1);
    assert.equal((check(flow404Ignored, "flow.1").observed as any).httpErrors, 1);
    assert.equal((check(flow404Ignored, "flow.1").observed as any).serverErrors, 0);
    assert.equal(flow404Ignored.gate.status, "PASS");

    const flow404Strict = await runScan(new URL("/", origin), config({
      checks: { axe: false, mobile: false },
      ignoreConsole: ["404"],
      gate: { failOnWarnings: true },
      flows: [{ steps: [{ action: "navigate", path: "/flow-404" }, { action: "assertVisible", selector: "#ok404" }] }],
    }));
    assert.equal(check(flow404Strict, "flow.1").status, "WARN");
    assert.equal(flow404Strict.gate.status, "BLOCKED");
  } finally {
    delete process.env.SHIPREADY_CRUD_USER;
    delete process.env.SHIPREADY_CRUD_PASS;
    delete process.env.SHIPREADY_CRUD_ITEM;
    crudApp.closeAllConnections();
    await new Promise<void>((resolve) => crudApp.close(() => resolve()));
  }
});

test("CLI --version, scan --help, doctor, init, and LF shebang entrypoint work safely", async () => {
  const cli = path.join(root, "dist/src/cli/mvp.js");
  const shebangHead = readFileSync(cli).subarray(0, 32);
  assert.ok(shebangHead.toString("utf8").startsWith("#!/usr/bin/env node\n"));
  assert.equal(shebangHead.includes(Buffer.from("\r\n")), false);

  const run = (args: string[], env = process.env, cwd = root) => new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = ""; let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, stdout, stderr }));
  });

  const ver = await run(["--version"]);
  assert.equal(ver.code, 0);
  assert.match(ver.stdout, /^shipready 0\.\d+\.\d+/);

  const scanHelp = await run(["scan", "--help"]);
  assert.equal(scanHelp.code, 0);
  assert.match(scanHelp.stdout, /Usage: shipready scan/);

  const docOk = await run(["doctor"]);
  assert.equal(docOk.code, 0, docOk.stdout);
  assert.match(docOk.stdout, /Playwright Chromium: ready/);
  assert.equal(/C:\\Users\\/i.test(docOk.stdout), false);

  const docMissing = await run(["doctor"], { ...process.env, PLAYWRIGHT_BROWSERS_PATH: path.join(outputs, "no-browser-here") });
  assert.equal(docMissing.code, 3);
  assert.match(docMissing.stdout, /Playwright Chromium: missing/);

  const initDir = path.join(outputs, "init-cwd");
  mkdirSync(initDir, { recursive: true });
  const initOk = await run(["init"], process.env, initDir);
  assert.equal(initOk.code, 0, initOk.stderr);
  const createdCfg = readConfig("shipready.config.json", initDir);
  assert.deepEqual(createdCfg.pages, ["/"]);

  const initOverwrite = await run(["init"], process.env, initDir);
  assert.equal(initOverwrite.code, 2);

  const initEscape = await run(["init", "--out", path.join("..", "outside.json")], process.env, initDir);
  assert.equal(initEscape.code, 2);
});

test("generated HTML reports pass axe-core accessibility with zero violations", async () => {
  const { createRequire } = await import("node:module");
  const { launchBrowser, closeBrowser } = await import("../src/mvp/browser.js");
  const req = createRequire(import.meta.url);
  const axe = req("axe-core") as typeof import("axe-core");

  const passing = await scan("/", { checks: { axe: false, mobile: false } });
  const broken = await scan("/bad", { discover: true, diagnostics: { includeRedactedPaths: true } });
  const htmlFiles = [
    path.join(outputs, "a11y-pass.html"),
    path.join(outputs, "a11y-broken.html"),
  ];
  writeFileSync(htmlFiles[0], renderHtml(passing), "utf8");
  writeFileSync(htmlFiles[1], renderHtml(broken), "utf8");

  const session = await launchBrowser();
  try {
    const context = await session.browser.newContext({ acceptDownloads: false });
    await context.route("**/*", (route) => route.request().url().startsWith("file:") ? route.continue() : route.abort());
    const page = await context.newPage();
    for (const file of htmlFiles) {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(`file:///${file.replace(/\\/g, "/")}`);
      await page.evaluate(axe.source);
      const violations = await page.evaluate(async () => {
        const res = await (globalThis as any).axe.run(document, { resultTypes: ["violations"] });
        return res.violations;
      });
      assert.deepEqual(violations, [], `Expected 0 axe violations for ${path.basename(file)}`);
    }
  } finally {
    assert.equal(await closeBrowser(session.server), true);
  }
});
