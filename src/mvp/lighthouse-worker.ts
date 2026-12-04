import { readFileSync } from "node:fs";
import path from "node:path";
import { launchBrowser, closeBrowser, contextFor } from "./browser.js";
import { Network } from "./network.js";
import { parseConfig, targetUrl } from "./config.js";
import type { Check } from "./report.js";

process.once("message", async (input: { url: string; config: unknown }) => {
  let session: Awaited<ReturnType<typeof launchBrowser>> | undefined;
  let network: Network | undefined;
  let check: Check = { id: "lighthouse", engine: "lighthouse", status: "ERROR", execution: "ERROR", expected: "Performance, SEO and best-practices measurements", observed: "Engine could not complete", nextAction: "Inspect the optional Lighthouse/Chromium installation and local page; raw audit output is omitted for privacy.", durationMs: 0, severity: "none", severityRationale: "Execution failure is not a target vulnerability." };
  try {
    const config = parseConfig(input.config); const target = targetUrl(input.url);
    let puppeteerMod: typeof import("puppeteer-core");
    let lighthouseMod: typeof import("lighthouse");
    try {
      [puppeteerMod, lighthouseMod] = await Promise.all([import("puppeteer-core"), import("lighthouse")]);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND") {
        check = { ...check, observed: "Optional lighthouse/puppeteer-core peer dependencies are not installed", nextAction: "Install optional peer dependencies (npm install --no-save lighthouse puppeteer-core) or disable checks.lighthouse." };
      }
      throw error;
    }
    const puppeteer = puppeteerMod.default;
    const lighthouse = lighthouseMod.default;
    network = new Network(target, config, Date.now() + config.limits.durationMs);
    session = await launchBrowser(true);
    const context = await contextFor(session.browser, network, false);
    await context.newPage();
    const arg = session.server.process().spawnargs.find((value) => value.startsWith("--user-data-dir="));
    if (!arg) throw new Error();
    const port = Number(readFileSync(path.join(arg.slice("--user-data-dir=".length), "DevToolsActivePort"), "utf8").split(/\r?\n/)[0].trim());
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error();
    const pptr = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null });
    try {
      const pages = await pptr.pages(); const page = pages.find((item) => item.url() === "about:blank");
      if (!page) throw new Error();
      const result = await lighthouse(target.href, { logLevel: "silent", onlyCategories: ["performance", "seo", "best-practices"], maxWaitForLoad: Math.min(15_000, config.limits.durationMs), disableStorageReset: true }, undefined, page);
      if (!result || result.lhr.runtimeError || network.stats.limitReached || network.stats.failed) throw new Error();
      const categories = Object.fromEntries(["performance", "seo", "best-practices"].map((id) => {
        const cat = result.lhr.categories[id];
        if (!cat || typeof cat.score !== "number" || !Number.isFinite(cat.score) || cat.score < 0 || cat.score > 1) throw new Error();
        return [id, { score: Math.round(cat.score * 100), nonPerfectAuditIds: cat.auditRefs.filter((ref) => { const audit = result.lhr.audits[ref.id]; return audit && typeof audit.score === "number" && audit.score < 1; }).map((ref) => ref.id) }];
      }));
      const hasBelow100 = Object.values(categories).some((category) => category.score < 100);
      check = { ...check, status: hasBelow100 ? "WARN" : "PASS", execution: "PASS", severity: hasBelow100 ? "context" : "none", severityRationale: hasBelow100 ? "Context-dependent measurement below 100; review audit IDs under comparable conditions." : "No failure severity assigned.", observed: { categories, requestStats: network.stats, context: "Separate unauthenticated Chromium; local HTTP request mediation; metrics vary and are not release-score thresholds. Accessibility uses axe separately." }, nextAction: "Review non-perfect audit IDs with Lighthouse documentation. Rerun under comparable conditions; no universal score threshold is enforced." };
    } finally { pptr.disconnect(); }
  } catch { /* Never emit raw Lighthouse diagnostics, URLs or page data. */ }
  finally {
    network?.stop();
    if (session && !await closeBrowser(session.server)) check = { ...check, status: "ERROR", execution: "ERROR", observed: "Lighthouse browser cleanup failed" };
  }
  if (process.send) await new Promise<void>((resolve) => process.send!(check, () => resolve()));
  process.exit(0);
});
