import { createRequire } from "node:module";
import { errors, type Browser, type BrowserServer, type ConsoleMessage, type Page } from "playwright";
import { withTimeout } from "../sr001/run-controls.js";
import { launchBrowser, closeBrowser, contextFor } from "./browser.js";
import { Network } from "./network.js";
import { checkLighthouse } from "./lighthouse.js";
import { type Config, type Step, targetUrl, parseConfig, validateEnvironment } from "./config.js";
import { finishReport, redactPathSegments, type Check, type Report } from "./report.js";

const require = createRequire(import.meta.url);
export const LIMITATIONS = [
  "Only authorized HTTP loopback applications are supported. HTTPS/HSTS, production infrastructure, authorization, payments and manual accessibility are NOT TESTED.",
  "Page/flow IDs refer to configuration order. Routes are omitted by default; optional redacted path hints (diagnostics.includeRedactedPaths) use conservative static-segment allowlisting for local troubleshooting only and do not guarantee complete anonymity. Selectors, credentials, cookie values, response bodies and browser messages are omitted. No screenshots or traces are captured.",
  "HTTP is mediated through a bounded direct IPv4/IPv6-loopback client; WebSockets and service workers are blocked. Browser transport restrictions are not OS-level isolation; DNS, preconnect, WebRTC/WebTransport and browser-internal traffic are NOT VERIFIED.",
  "Automatic discovery follows only a bounded selection of same-origin links, with GET/HEAD only. GET routes must be safe to visit. Flows are isolated from page audits and each other.",
  "Mobile checks detect horizontal document overflow at a 390px viewport only. Lighthouse measurements vary with environment and request mediation. Automated checks do not certify launch readiness.",
];
const finite = (value: unknown): number => typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(1e9, Math.round(value))) : 0;
function isSelfBlockedConsoleError(message: ConsoleMessage, network: Network, page: Page, blockedBefore: number): boolean {
  if (!message.text().includes("net::ERR_BLOCKED_BY_CLIENT")) return false;
  if (message.args().length > 0) return false;
  const blockedNow = network.stats.blockedOrigin + network.stats.blockedMethod + network.stats.blockedRedirects;
  return network.wasPolicyAborted(page, message.location().url) || blockedNow > blockedBefore;
}
function classifyStepError(error: unknown, action: Step["action"]): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message === "NAVIGATION_HTTP_ERROR") return "navigation-http-error";
  if (/strict mode violation/i.test(message)) return "strict-mode-multiple-matches";
  if (error instanceof errors.TimeoutError || /timeout/i.test(message)) {
    if (action === "assertUrl") return "url-mismatch-timeout";
    if (action === "navigate") return "navigation-timeout";
    if (action === "assertVisible") return "element-not-visible-timeout";
    return "step-timeout";
  }
  if (/selector|syntax/i.test(message)) return "invalid-selector";
  return "step-failed";
}
export async function runScan(urlInput: URL, config: Config): Promise<Report> {
  config = parseConfig(config); validateEnvironment(config);
  const target = targetUrl(urlInput.href);
  const started = Date.now(); const deadline = started + config.limits.durationMs;
  const network = new Network(target, config, deadline);
  const checks: Check[] = [];
  const secrets = new Set(config.flows.flatMap((f) => f.steps.filter((s) => s.env).map((s) => process.env[s.env!] ?? "")).filter(Boolean));
  let server: BrowserServer | undefined; let browser: Browser | undefined;
  let timedOut = false; let cleanup = true;
  let closePromise: Promise<boolean> | undefined;
  const stopBrowser = (): Promise<boolean> => {
    if (!server) return Promise.resolve(true);
    return (closePromise ??= closeBrowser(server));
  };
  const initialPaths = config.pages.length ? config.pages : [`${target.pathname}${target.search}${target.hash}`];
  const pages = [...new Set(initialPaths)];
  const pageSources: ("configured" | "discovered")[] = pages.map(() => "configured");
  const required = [...config.gate.required];
  let pagesVisited = 0; let flowsExecuted = 0; let stepsExecuted = 0; let discoveredOmitted = 0;
  let chromiumVersion: string | null = null;
  const add = (id: string, engine: string, status: Check["status"], expected: unknown, observed: unknown, nextAction: string, execution: Check["execution"] = status === "ERROR" ? "ERROR" : status === "NOT TESTED" ? "NOT TESTED" : "PASS", durationMs = 0): void => {
    checks.push({ id, engine, status, execution, expected, observed, nextAction, durationMs, severity: status === "FAIL" ? "high" : status === "WARN" ? "context" : "none", severityRationale: status === "FAIL" ? "An explicit automated condition failed; review the scoped evidence." : status === "WARN" ? "Context-dependent observation; review applicability to this application." : "No failure severity assigned." });
  };
  const timer = setTimeout(() => { timedOut = true; network.stop(); void stopBrowser(); }, Math.max(1, deadline - Date.now()));
  try {
    try { ({ server, browser } = await launchBrowser()); chromiumVersion = browser.version(); }
    catch { add("browser.setup", "playwright", "ERROR", "Chromium starts", "Browser unavailable", "Install the pinned Chromium with npm exec -- playwright install chromium, then rerun."); }
    for (let index = 0; index < pages.length; index += 1) {
      const id = `page.${index + 1}`; const pageStarted = Date.now();
      const source = pageSources[index] ?? "configured";
      required.push(`${id}.health`);
      if (config.checks.axe) required.push(`${id}.axe`);
      if (config.checks.mobile) required.push(`${id}.mobile`);
      if (!browser || timedOut) {
        for (const [suffix, engine] of [["health", "playwright"], ["security", "passive-http"], ["axe", "axe-core"], ["mobile", "playwright"]]) add(`${id}.${suffix}`, engine, suffix === "health" ? "ERROR" : "NOT TESTED", "Page check executes", "Browser unavailable or scan deadline exceeded", "Resolve browser setup/deadline and rerun.");
        continue;
      }
      const context = await contextFor(browser, network, false);
      const page = await context.newPage(); page.setDefaultTimeout(config.limits.stepMs); page.setDefaultNavigationTimeout(config.limits.stepMs);
      const before = { ...network.stats };
      const beforeBlocked = before.blockedOrigin + before.blockedMethod + before.blockedRedirects;
      const responsesBefore = network.responses.length;
      const statusesBefore = network.httpErrorStatuses.length;
      let exceptions = 0; let consoleErrors = 0; let ignoredConsoleErrors = 0;
      page.on("pageerror", () => { exceptions += 1; });
      page.on("console", (message) => {
        if (message.type() !== "error") return;
        if (isSelfBlockedConsoleError(message, network, page, beforeBlocked)) return;
        if (config.ignoreConsole.some((text) => message.text().includes(text))) ignoredConsoleErrors += 1;
        else consoleErrors += 1;
      });
      let navigation = false; let status: number | null = null;
      try {
        status = await network.navigate(page, new URL(pages[index], target.origin).href); navigation = true;
        if (navigation) pagesVisited += 1;
      } catch { /* Sanitized outcome below. */ }
      if (navigation && !timedOut && config.limits.settleMs > 0) {
        const settleBudget = Math.min(config.limits.settleMs, Math.max(0, deadline - Date.now()));
        if (settleBudget > 0) await page.waitForTimeout(settleBudget).catch(() => undefined);
      }
      const documentResponses = network.responses.slice(responsesBefore);
      const finalDocument = documentResponses.at(-1);
      const htmlPage = finalDocument?.html === true;
      const httpErrors = network.stats.httpErrors - before.httpErrors;
      const networkFailures = network.stats.failed - before.failed;
      const blocked = network.stats.blockedOrigin - before.blockedOrigin + network.stats.blockedMethod - before.blockedMethod + network.stats.blockedWebSockets - before.blockedWebSockets + network.stats.blockedRedirects - before.blockedRedirects;
      const httpErrorStatuses = [...new Set(network.httpErrorStatuses.slice(statusesBefore))].sort((a, b) => a - b);
      const failureReasons: string[] = [];
      if (timedOut) failureReasons.push("scan-deadline-exceeded");
      if (network.stats.limitReached) failureReasons.push("request-limit-reached");
      if (networkFailures > 0) failureReasons.push("network-request-failed");
      if (network.stats.navigationTimeouts > before.navigationTimeouts) failureReasons.push("navigation-timeout");
      if (!navigation && !timedOut && network.stats.blockedMainFrameOrigin > before.blockedMainFrameOrigin) failureReasons.push("blocked-off-origin-redirect");
      else if (!navigation && !timedOut && !networkFailures && network.stats.navigationTimeouts === before.navigationTimeouts) failureReasons.push("navigation-failed");
      if (status !== null && status >= 400) failureReasons.push(`document-http-${status}`);
      if (exceptions > 0) failureReasons.push("uncaught-page-exception");
      if (consoleErrors > 0) failureReasons.push("console-error");
      if (httpErrors > 0) failureReasons.push("same-origin-http-error");
      if (blocked > 0 && !failureReasons.length) failureReasons.push("blocked-policy-requests");
      if (ignoredConsoleErrors > 0) failureReasons.push("ignored-console-errors");
      const observedHealth: Record<string, unknown> = {
        source,
        navigation,
        status,
        exceptions,
        consoleErrors,
        ignoredConsoleErrors,
        httpErrors,
        httpErrorStatuses,
        networkFailures,
        blockedRequests: blocked,
        failureReasons,
      };
      if (config.diagnostics.includeRedactedPaths) observedHealth.redactedPath = redactPathSegments(pages[index], secrets);
      add(`${id}.health`, "playwright", timedOut || network.stats.limitReached || networkFailures || network.stats.navigationTimeouts > before.navigationTimeouts ? "ERROR" : !navigation || status === null || status >= 400 || exceptions || consoleErrors || httpErrors ? "FAIL" : blocked || ignoredConsoleErrors ? "WARN" : "PASS",
        { navigation: true, statusBelow: 400, exceptions: 0, consoleErrors: 0, sameOriginFailedRequests: 0 },
        observedHealth,
        `Revisit ${source} page ${index + 1}; inspect browser/network locally and fix the failed condition. Raw messages are omitted.`, undefined, Date.now() - pageStarted);
      if (finalDocument) {
        const missingHeaders = Object.entries(finalDocument.headerPresence).filter(([, present]) => !present).map(([name]) => name);
        const cookies = documentResponses.reduce((total, item) => ({ count: total.count + item.cookies.count, missingSecure: total.missingSecure + item.cookies.missingSecure, missingHttpOnly: total.missingHttpOnly + item.cookies.missingHttpOnly, missingSameSite: total.missingSameSite + item.cookies.missingSameSite }), { count: 0, missingSecure: 0, missingHttpOnly: 0, missingSameSite: 0 });
        add(`${id}.security`, "passive-http", missingHeaders.length || cookies.missingHttpOnly || cookies.missingSameSite ? "WARN" : "PASS", { headerPresence: true, cookieAttributesReviewed: true }, { headerPresence: finalDocument.headerPresence, missingHeaders, cookies, https: "NOT TESTED", hsts: "NOT TESTED", secureCookieContext: "HTTP loopback; missing Secure alone does not fail this check" }, "Review header policy and cookie purpose. Presence does not prove a correct policy; HttpOnly may be inapplicable to script-readable cookies.");
      } else add(`${id}.security`, "passive-http", "NOT TESTED", "Response headers available", "No document response", "Resolve navigation and rerun.");
      if (navigation && htmlPage && status !== null && status < 400 && !timedOut) {
        if (config.checks.axe) {
          const t = Date.now();
          try {
            const axe = require("axe-core") as typeof import("axe-core");
            const ruleIds = new Set(axe.getRules().map((rule) => rule.ruleId));
            // Inspector evaluation runs the trusted engine without inserting an
            // inline script that the application's CSP would correctly reject.
            await page.evaluate(axe.source);
            const raw = await withTimeout(page.evaluate(async () => {
              const axe = (globalThis as unknown as { axe: { run: (document: Document, options: unknown) => Promise<{ violations: { id: string; impact: string | null; nodes: unknown[] }[]; incomplete: unknown[] }> } }).axe;
              const result = await axe.run(document, { resultTypes: ["violations", "incomplete"] });
              return { violations: result.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })), incomplete: result.incomplete.length };
            }), Math.min(config.limits.stepMs, Math.max(1, deadline - Date.now())), "axe");
            const violations = raw.violations.slice(0, 200).filter((v) => ruleIds.has(v.id)).map((v) => ({ rule: v.id, impact: ["minor", "moderate", "serious", "critical"].includes(v.impact ?? "") ? v.impact : "unknown", nodes: finite(v.nodes) }));
            add(`${id}.axe`, "axe-core", violations.length ? "FAIL" : finite(raw.incomplete) ? "WARN" : "PASS", { violations: 0 }, { violations, incompleteRules: finite(raw.incomplete) }, `Use the rule ID with axe documentation to inspect ${source} page ${index + 1}; manual accessibility review remains necessary.`, undefined, Date.now() - t);
          } catch { add(`${id}.axe`, "axe-core", "ERROR", "Automated accessibility executes", "Engine could not complete", "Inspect the page/CSP and installed axe-core; rerun after resolving the engine failure.", undefined, Date.now() - t); }
        } else add(`${id}.axe`, "axe-core", "NOT TESTED", "Optional accessibility", "Disabled by configuration", "Enable checks.axe to run automated accessibility.");
        if (config.checks.mobile) {
          try {
            await page.setViewportSize({ width: 390, height: 844 });
            const dimensions = await withTimeout(page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth })), Math.min(config.limits.stepMs, Math.max(1, deadline - Date.now())), "mobile");
            const viewport = finite(dimensions.viewport); const content = finite(dimensions.content);
            add(`${id}.mobile`, "playwright", viewport === 0 ? "ERROR" : content > viewport + 1 ? "WARN" : "PASS", { viewportWidth: 390, overflowTolerancePx: 1 }, { viewportWidth: viewport, contentWidth: content, overflowPx: Math.max(0, content - viewport) }, `Inspect ${source} page ${index + 1} at 390px width; this rule only detects document-level horizontal overflow.`);
          } catch { add(`${id}.mobile`, "playwright", "ERROR", "Mobile dimensions available", "Browser check failed", "Resolve page/browser errors and rerun."); }
        } else add(`${id}.mobile`, "playwright", "NOT TESTED", "Optional mobile overflow", "Disabled by configuration", "Enable checks.mobile to run this rule.");
        if (config.discover) {
          try {
            const links = await withTimeout(page.locator("a[href]").evaluateAll((elements) => elements.slice(0, 100).map((e) => (e as HTMLAnchorElement).href)), Math.min(config.limits.stepMs, Math.max(1, deadline - Date.now())), "links");
            for (const link of links) {
              try { const found = new URL(link); const route = `${found.pathname}${found.search}`;
                if (network.allowed(found) && !pages.includes(route)) {
                  if (pages.length < config.limits.pages) { pages.push(route); pageSources.push("discovered"); }
                  else discoveredOmitted += 1;
                }
              } catch { /* Invalid links are outside the discovery plan. */ }
            }
          } catch { add(`${id}.discovery`, "playwright", "ERROR", "Bounded links inspected", "Link discovery failed", "Inspect configured navigation and rerun."); }
        }
      } else {
        for (const [suffix, engine] of [["axe", "axe-core"], ["mobile", "playwright"]]) add(`${id}.${suffix}`, engine, "NOT TESTED", "Successful HTML navigation", "HTML navigation prerequisite unavailable", "Provide a successful HTML document and rerun.");
      }
      await withTimeout(context.close(), 3000, "context close").catch(() => { cleanup = false; });
    }
    for (let index = 0; index < config.flows.length; index += 1) {
      const id = `flow.${index + 1}`; required.push(id);
      const flow = config.flows[index]; const t = Date.now();
      if (!browser || timedOut) { add(id, "playwright", "ERROR", "Configured flow executes", "Browser unavailable or deadline exceeded", "Resolve setup/deadline and rerun."); continue; }
      const context = await contextFor(browser, network, true); const page: Page = await context.newPage();
      page.setDefaultTimeout(config.limits.stepMs); page.setDefaultNavigationTimeout(config.limits.stepMs);
      const before = { ...network.stats };
      const beforeBlocked = before.blockedOrigin + before.blockedMethod + before.blockedRedirects;
      const statusesBefore = network.httpErrorStatuses.length;
      let assertions = 0; let failedStep: number | null = null; let completedSteps = 0; let pageExceptions = 0;
      let consoleErrors = 0; let ignoredConsoleErrors = 0; let failureReason: string | null = null;
      page.on("pageerror", () => { pageExceptions += 1; });
      page.on("console", (message) => {
        if (message.type() !== "error") return;
        if (isSelfBlockedConsoleError(message, network, page, beforeBlocked)) return;
        if (config.ignoreConsole.some((text) => message.text().includes(text))) ignoredConsoleErrors += 1;
        else consoleErrors += 1;
      });
      flowsExecuted += 1;
      for (let stepIndex = 0; stepIndex < flow.steps.length; stepIndex += 1) {
        const step = flow.steps[stepIndex]; stepsExecuted += 1;
        try {
          if (timedOut) throw new Error("timeout");
          if (step.action === "navigate") { const status = await network.navigate(page, new URL(step.path!, target.origin).href); if (status >= 400) throw new Error("NAVIGATION_HTTP_ERROR"); }
          if (step.action === "fill") await page.locator(step.selector!).fill(process.env[step.env!]!);
          if (step.action === "click") await page.locator(step.selector!).click();
          if (step.action === "assertVisible") { await page.locator(step.selector!).first().waitFor({ state: "visible" }); assertions += 1; }
          if (step.action === "assertUrl") { await page.waitForURL(new URL(step.path!, target.origin).href, { timeout: config.limits.stepMs }); assertions += 1; }
          completedSteps += 1;
        } catch (error) { failedStep = stepIndex + 1; failureReason = classifyStepError(error, step.action); break; }
      }
      if (!failedStep && !timedOut && config.limits.settleMs > 0) {
        const settleBudget = Math.min(config.limits.settleMs, Math.max(0, deadline - Date.now()));
        if (settleBudget > 0) await page.waitForTimeout(settleBudget).catch(() => undefined);
      }
      const blockedMainFrame = network.stats.blockedMainFrameOrigin - before.blockedMainFrameOrigin;
      const blockedOriginDelta = network.stats.blockedOrigin - before.blockedOrigin;
      const blockedSubresources = Math.max(0, blockedOriginDelta - blockedMainFrame);
      const blockedWriteOrMainFrame = network.stats.blockedMethod > before.blockedMethod || blockedMainFrame > 0;
      const flowServerErrors = network.stats.serverErrors - before.serverErrors;
      const flowHttpErrors = network.stats.httpErrors - before.httpErrors;
      const httpErrorStatuses = [...new Set(network.httpErrorStatuses.slice(statusesBefore))].sort((a, b) => a - b);
      const engineError = timedOut || network.stats.limitReached || network.stats.failed > before.failed || network.stats.navigationTimeouts > before.navigationTimeouts;
      if (!failureReason) {
        if (engineError) failureReason = "engine-or-timeout-error";
        else if (blockedWriteOrMainFrame) failureReason = "blocked-write-or-main-frame-origin";
        else if (pageExceptions > 0) failureReason = "uncaught-page-exception";
        else if (flowServerErrors > 0) failureReason = "same-origin-server-error";
        else if (consoleErrors > 0) failureReason = "console-error";
        else if (blockedSubresources > 0) failureReason = "blocked-external-subresource";
        else if (flowHttpErrors > 0) failureReason = "same-origin-http-error";
      }
      const flowStatus: Check["status"] = engineError
        ? "ERROR"
        : failedStep || !assertions || blockedWriteOrMainFrame || pageExceptions || flowServerErrors || consoleErrors
          ? "FAIL"
          : blockedSubresources > 0 || ignoredConsoleErrors > 0 || flowHttpErrors > 0
            ? "WARN"
            : "PASS";
      add(id, "playwright", flowStatus, { meaningfulAssertionRequired: true, steps: flow.steps.length }, { assertionsPassed: assertions, completedSteps, failedStep, failedAction: failedStep ? flow.steps[failedStep - 1].action : null, failureReason, omittedSteps: flow.steps.length - completedSteps - (failedStep ? 1 : 0), scopeBlocked: blockedWriteOrMainFrame, blockedSubresources, pageExceptions, consoleErrors, ignoredConsoleErrors, httpErrors: flowHttpErrors, serverErrors: flowServerErrors, httpErrorStatuses }, `Rerun configured flow ${index + 1}${failedStep ? `, inspect step ${failedStep} (${flow.steps[failedStep - 1].action}: ${failureReason})` : failureReason ? ` (${failureReason})` : ""}. Check the configured selector/URL and fake test credentials locally; values are omitted.`, undefined, Date.now() - t);
      await withTimeout(context.close(), 3000, "flow close").catch(() => { cleanup = false; });
    }
    if (!config.flows.length) add("flows", "playwright", "NOT TESTED", "User-defined assertion flows", "No flows configured", "Add a declarative critical journey with an assertion.");
  } catch {
    add("orchestrator", "shipready", "ERROR", "All planned checks execute", "Browser/orchestration failure", "Resolve browser setup or the scan limits and rerun; raw errors are omitted.");
  } finally {
    network.stop();
    cleanup = await stopBrowser() && cleanup;
    clearTimeout(timer);
  }
  // Every requested flow/page still appears when an earlier engine failed.
  for (let i = 0; i < pages.length; i += 1) for (const suffix of ["health", "security", "axe", "mobile"]) {
    const id = `page.${i + 1}.${suffix}`;
    if (!checks.some((c) => c.id === id)) add(id, suffix === "axe" ? "axe-core" : suffix === "security" ? "passive-http" : "playwright", "NOT TESTED", "Planned check executes", "Earlier engine failure", "Resolve earlier ERROR and rerun.");
  }
  for (let i = 0; i < config.flows.length; i += 1) if (!checks.some((c) => c.id === `flow.${i + 1}`)) add(`flow.${i + 1}`, "playwright", "NOT TESTED", "Configured flow executes", "Earlier engine failure", "Resolve earlier ERROR and rerun.");
  for (let i = 0; i < pages.length; i += 1) { required.push(`page.${i + 1}.health`); if (config.checks.axe) required.push(`page.${i + 1}.axe`); if (config.checks.mobile) required.push(`page.${i + 1}.mobile`); }
  for (let i = 0; i < config.flows.length; i += 1) required.push(`flow.${i + 1}`);
  add("browser.cleanup", "playwright", cleanup ? "PASS" : "ERROR", "Browser process exits", { processExited: cleanup }, "If cleanup failed, inspect remaining project-launched browser processes before rerunning.");
  add("scope", "shipready", timedOut || network.stats.limitReached ? "ERROR" : network.stats.blockedOrigin || network.stats.blockedMethod || network.stats.blockedWebSockets || network.stats.blockedRedirects ? "WARN" : "PASS", { sameOrigin: true, requestLimit: config.limits.requests, durationMs: config.limits.durationMs }, { ...network.stats, cookies: network.cookieStats, deadlineReached: timedOut }, "Review blocked dependencies and explicit action consent; network control is application-level only.");
  const remaining = deadline - Date.now();
  checks.push(config.checks.lighthouse ? await checkLighthouse(target, config, Math.max(0, config.limits.requests - network.stats.attempted), remaining) : { id: "lighthouse", engine: "lighthouse", status: "NOT TESTED", execution: "NOT TESTED", expected: "Optional performance/SEO/best-practices", observed: "Disabled by configuration", nextAction: "Enable checks.lighthouse for a separate unauthenticated navigation.", durationMs: 0, severity: "none", severityRationale: "No failure severity assigned." });
  if (config.checks.lighthouse) required.push("lighthouse");
  const lh = checks.find((check) => check.id === "lighthouse");
  const lhStats = (lh?.observed as { requestStats?: { dispatched?: number } } | null)?.requestStats;
  const lighthouseRequests = typeof lhStats?.dispatched === "number" ? lhStats.dispatched : config.checks.lighthouse ? null : 0;
  return finishReport({ target, config, checks, required, started, chromiumVersion, coverage: { pagesPlanned: pages.length, pagesVisited, flowsPlanned: config.flows.length, flowsExecuted, stepsPlanned: config.flows.reduce((n, f) => n + f.steps.length, 0), stepsExecuted, discoveredOmitted, requests: network.stats.dispatched + (lighthouseRequests ?? 0), coreHttpRequests: network.stats.dispatched, lighthouseHttpRequests: lighthouseRequests, requestCountComplete: lighthouseRequests !== null, networkIsolation: "NOT VERIFIED", limits: config.limits, limitations: LIMITATIONS } });
}
