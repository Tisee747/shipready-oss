#!/usr/bin/env node
import { accessSync, constants, existsSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { ensureDirectoryWithinRoot, ensureFileDestinationWithinRoot } from "../sr001/workspace-paths.js";
import { InputError, parseConfig, readConfig, targetUrl, validateEnvironment } from "../mvp/config.js";
import { runScan } from "../mvp/runner.js";
import { exitCode, version, writeReports } from "../mvp/report.js";

const HELP = `ShipReady — local release checklist

Usage: shipready scan <url> [--config <json>] [--out <directory>]
       shipready init [--out <file>]
       shipready doctor
       shipready --version
       shipready --help

Only authorized HTTP localhost / 127.0.0.1 / [::1] apps are supported. Reads are
bounded to one origin. Explicit test-environment consent and exact write
paths are required for action flows. No screenshots, traces, or raw messages.
HTTP routing and WebSocket interception are not an OS network sandbox.

Offline report.html and schema-v2 report.json default to artifacts/shipready.
Config/output paths stay under the invocation directory without symlinks.

Exit codes: 0 gate PASS (warnings allowed by default), 1 gate BLOCKED,
2 invalid arguments/config/environment, 3 engine/report error or indeterminate.
See docs/MVP_USAGE.md for config, coverage and privacy limitations.
`;

const STARTER_CONFIG = {
  pages: ["/"],
  checks: { axe: true, mobile: true, lighthouse: false },
  limits: { pages: 5, requests: 100, durationMs: 60000, stepMs: 3000, requestsPerSecond: 20, settleMs: 250 },
  gate: { required: ["page.1.health", "page.1.axe"], failOnWarnings: false },
};

const cliRequire = createRequire(import.meta.url);

function runDoctor(): number {
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  let chromiumReady = false;
  try {
    accessSync(chromium.executablePath(), constants.R_OK);
    chromiumReady = true;
  } catch {
    chromiumReady = false;
  }
  const hasOptional = (pkg: string): boolean => {
    try { cliRequire.resolve(`${pkg}/package.json`); return true; }
    catch { return false; }
  };
  const lighthouseInstalled = hasOptional("lighthouse");
  const puppeteerInstalled = hasOptional("puppeteer-core");
  process.stdout.write(
    `ShipReady doctor (v${version("shipready")})\n` +
    `- Platform: ${process.platform}/${process.arch} (verified alpha scope: Windows/Node 24)\n` +
    `- Node.js: ${process.version} (${nodeMajor === 24 ? "supported baseline" : "outside verified Node 24 baseline"})\n` +
    `- Playwright Chromium: ${chromiumReady ? "ready" : "missing — run: npx playwright install chromium"}\n` +
    `- Optional Lighthouse peers: ${lighthouseInstalled && puppeteerInstalled ? "installed" : "not installed (optional)"}\n`
  );
  return chromiumReady ? 0 : 3;
}

function runInit(args: string[]): number {
  const options = new Map<string, string>();
  for (let index = 1; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1];
    if (key !== "--out" || options.has(key) || !value || value.startsWith("--")) {
      throw new InputError("init accepts at most one --out <file> option");
    }
    options.set(key, value);
  }
  const root = realpathSync(process.cwd());
  const requested = path.resolve(root, options.get("--out") ?? "shipready.config.json");
  let destination: string;
  try {
    destination = ensureFileDestinationWithinRoot(root, requested);
  } catch {
    throw new InputError("config output must be a regular file inside the current working directory without symlinks");
  }
  if (existsSync(destination)) {
    throw new InputError("config file already exists; choose a new path or edit it directly");
  }
  writeFileSync(destination, `${JSON.stringify(STARTER_CONFIG, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  const relativeDest = path.relative(root, destination).split(path.sep).join("/");
  process.stdout.write(`Created starter config at ${relativeDest}.\nNext step: shipready scan http://localhost:3000 --config ${relativeDest}\n`);
  return 0;
}

export async function runCli(args: string[]): Promise<number> {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) { process.stdout.write(HELP); return 0; }
  if (args.length === 2 && ["scan", "init", "doctor"].includes(args[0]) && ["--help", "-h"].includes(args[1])) { process.stdout.write(HELP); return 0; }
  if (args.length === 1 && ["--version", "-v"].includes(args[0])) { process.stdout.write(`shipready ${version("shipready")}\n`); return 0; }
  if (args.length === 1 && args[0] === "doctor") { return runDoctor(); }
  if (args[0] === "init") {
    try { return runInit(args); }
    catch (error) { process.stderr.write(`Error: ${error instanceof InputError ? error.message : "invalid input"}.\n`); return 2; }
  }
  let parsed: { url: URL; config: ReturnType<typeof parseConfig>; root: string; output: string };
  try {
    if (args[0] !== "scan" || !args[1] || args[1].startsWith("--")) throw new InputError("expected scan <url>; use --help for usage");
    const url = targetUrl(args[1]); const options = new Map<string, string>();
    for (let index = 2; index < args.length; index += 2) {
      const key = args[index]; const value = args[index + 1];
      if (!["--out", "--config"].includes(key) || options.has(key) || !value || value.startsWith("--")) throw new InputError("unknown, duplicate or missing option value");
      options.set(key, value);
    }
    const root = realpathSync(process.cwd());
    const config = options.has("--config") ? readConfig(options.get("--config")!, root) : parseConfig();
    validateEnvironment(config);
    let output: string;
    try {
      output = ensureDirectoryWithinRoot(root, path.resolve(root, options.get("--out") ?? "artifacts/shipready"));
      for (const name of ["report.json", "report.html"]) ensureFileDestinationWithinRoot(root, path.join(output, name));
    } catch { throw new InputError("output must be a directory inside the current working directory without symlinks"); }
    parsed = { url, config, root, output };
  } catch (error) { process.stderr.write(`Error: ${error instanceof InputError ? error.message : "invalid input"}.\n`); return 2; }
  try {
    const report = await runScan(parsed.url, parsed.config);
    writeReports(report, parsed.root, parsed.output);
    process.stdout.write(`ShipReady gate: ${report.gate.status}. ${report.summary.FAIL} FAIL, ${report.summary.WARN} WARN, ${report.summary.ERROR} ERROR, ${report.summary["NOT TESTED"]} NOT TESTED.\nReports saved in the requested local output directory.\n`);
    return exitCode(report);
  } catch { process.stderr.write("Error: scan or local report write failed; no passing result is claimed.\n"); return 3; }
}
function isMainModule(metaUrl: string): boolean {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(metaUrl));
  }
}
if (isMainModule(import.meta.url)) {
  void runCli(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch(() => { process.stderr.write("Error: unexpected scanner failure.\n"); process.exitCode = 3; });
}
