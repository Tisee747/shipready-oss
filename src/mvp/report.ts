import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ensureFileDestinationWithinRoot } from "../sr001/workspace-paths.js";
import type { Config } from "./config.js";
export type Status = "PASS" | "FAIL" | "WARN" | "NOT TESTED" | "ERROR";
export interface Check {
  id: string; engine: string; version?: string; status: Status; execution: "PASS" | "ERROR" | "NOT TESTED";
  severity: "high" | "context" | "none"; severityRationale: string;
  expected: unknown; observed: unknown; nextAction: string; durationMs: number;
}
export interface Report {
  schemaVersion: 2;
  tool: { name: string; version: string; node: string; platform: string; chromium: string | null };
  startedAt: string; finishedAt: string; durationMs: number;
  target: { origin: string; routesIncluded: boolean };
  checks: Check[]; coverage: Record<string, unknown>;
  gate: { status: "PASS" | "BLOCKED" | "INDETERMINATE"; blocking: string[]; missing: string[]; required: string[]; failOnWarnings: boolean };
  summary: Record<Status, number>;
}
const require = createRequire(import.meta.url);
export function version(name: string): string {
  try {
    if (name === "shipready") return JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")).version;
    return require(`${name}/package.json`).version;
  } catch { return "unavailable"; }
}
const SAFE_STATIC_SEGMENTS = new Set([
  "about", "accessibility", "account", "accounts", "activate", "admin", "analytics", "api", "assets", "audit",
  "auth", "billing", "blog", "callback", "cart", "checkout", "confirm", "console", "contact", "create",
  "dashboard", "details", "discover", "docs", "edit", "error", "errors", "explore", "faq", "features", "feed",
  "forgot-password", "health", "help", "home", "inbox", "index", "invite", "invites", "items", "legal", "list",
  "login", "logout", "members", "messages", "metrics", "missing", "new", "news", "not-found", "notifications",
  "oauth", "orders", "overview", "password", "portal", "preferences", "pricing", "privacy", "products",
  "profile", "profiles", "projects", "public", "register", "reports", "reset", "reset-password", "search",
  "security", "session", "sessions", "settings", "signin", "sign-in", "signout", "sign-out", "signup",
  "sign-up", "static", "status", "summary", "support", "teams", "terms", "token", "tokens", "user", "users",
  "verify", "workspace",
]);
const TOKEN_TAIL_PARENTS = new Set([
  "activate", "activation", "auth-callback", "callback", "confirm", "confirm-email", "invitation", "invite",
  "invites", "magic", "magic-link", "oauth", "password-reset", "recover", "recovery", "reset", "reset-password",
  "session", "sessions", "share", "shared", "sso", "token", "tokens", "unsubscribe", "verify", "verify-email",
]);
const IDENTIFIER_PARENTS = new Set([
  "account", "accounts", "article", "articles", "author", "authors", "client", "clients", "customer",
  "customers", "document", "documents", "file", "files", "invoice", "invoices", "item", "items", "member",
  "members", "order", "orders", "org", "orgs", "post", "posts", "product", "products", "profile", "profiles",
  "project", "projects", "team", "teams", "tenant", "tenants", "ticket", "tickets", "u", "user", "users",
]);
function matchesSecret(segment: string, decoded: string | null, secrets: Set<string>): boolean {
  const segLower = segment.toLowerCase();
  const decLower = decoded?.toLowerCase() ?? null;
  for (const secret of secrets) {
    if (!secret) continue;
    if (segment === secret || decoded === secret) return true;
    const encoded = encodeURIComponent(secret).toLowerCase();
    const b64 = Buffer.from(secret).toString("base64");
    if (segLower === encoded || decLower === encoded || segment === b64 || decoded === b64) return true;
    if (secret.length >= 4) {
      const sLower = secret.toLowerCase();
      if (segLower.includes(sLower) || (decLower !== null && decLower.includes(sLower))) return true;
      if (segLower.includes(encoded) || (decLower !== null && decLower.includes(encoded))) return true;
      if (segment.includes(b64) || (decoded !== null && decoded.includes(b64))) return true;
    }
  }
  return false;
}
export function redactPathSegments(route: string, secrets: Set<string> = new Set()): string {
  let pathname = "/";
  try { pathname = new URL(route, "http://127.0.0.1").pathname || "/"; } catch { return "/[REDACTED]"; }
  let redactTail = false;
  let prevParent = "";
  const segments = pathname.split("/").map((segment) => {
    if (!segment) return "";
    if (redactTail) return "[REDACTED]";
    let decoded: string | null = null;
    try { decoded = decodeURIComponent(segment); } catch { decoded = null; }
    const normalized = (decoded ?? segment).toLowerCase();
    if (TOKEN_TAIL_PARENTS.has(prevParent)) {
      redactTail = true;
      return "[REDACTED]";
    }
    if (IDENTIFIER_PARENTS.has(prevParent)) {
      prevParent = "";
      return "[REDACTED]";
    }
    if (matchesSecret(segment, decoded, secrets)) {
      prevParent = "";
      return "[REDACTED]";
    }
    const nextParent = TOKEN_TAIL_PARENTS.has(normalized) || IDENTIFIER_PARENTS.has(normalized) ? normalized : "";
    if (segment.includes("%") || !/^[a-z]+(?:-[a-z]+)*$/.test(segment) || !SAFE_STATIC_SEGMENTS.has(segment)) {
      prevParent = nextParent;
      return "[REDACTED]";
    }
    prevParent = nextParent;
    return segment;
  });
  return segments.join("/") || "/";
}
export function finishReport(input: { target: URL; config: Config; checks: Check[]; required: string[]; started: number; chromiumVersion: string | null; coverage: Record<string, unknown> }): Report {
  const { target, config, checks, started, coverage } = input;
  for (const c of checks) c.version = c.engine === "shipready" ? version("shipready") : ["playwright", "axe-core", "lighthouse"].includes(c.engine) ? version(c.engine) : process.version;
  const blocking = checks.filter((c) => c.status === "FAIL" || config.gate.failOnWarnings && c.status === "WARN").map((c) => c.id);
  const required = [...new Set(input.required)];
  const missing = required.filter((id) => !checks.some((c) => c.id === id && c.execution === "PASS" && ["PASS", "FAIL", "WARN"].includes(c.status)));
  const errors = checks.some((c) => c.execution === "ERROR" || c.status === "ERROR");
  const summary: Record<Status, number> = { PASS: 0, FAIL: 0, WARN: 0, "NOT TESTED": 0, ERROR: 0 };
  for (const c of checks) summary[c.status] += 1;
  const report: Report = {
    schemaVersion: 2, tool: { name: "shipready", version: version("shipready"), node: process.version, platform: `${process.platform}/${process.arch}`, chromium: input.chromiumVersion },
    startedAt: new Date(started).toISOString(), finishedAt: new Date().toISOString(), durationMs: Date.now() - started,
    target: { origin: target.origin, routesIncluded: config.diagnostics.includeRedactedPaths }, checks, coverage, summary,
    gate: { status: blocking.length ? "BLOCKED" : errors || missing.length ? "INDETERMINATE" : "PASS", blocking, missing, required, failOnWarnings: config.gate.failOnWarnings },
  };
  // Last-line defense for runtime env inputs. Never serialize config, selectors or raw errors.
  const secrets = new Set(config.flows.flatMap((f) => f.steps.filter((s) => s.env).map((s) => process.env[s.env!] ?? "")).filter(Boolean));
  const scrub = (value: unknown): unknown => {
    if (typeof value === "string") { let safe = value; for (const secret of secrets) if (secret.length >= 4) for (const variant of [secret, encodeURIComponent(secret), Buffer.from(secret).toString("base64")]) safe = safe.split(variant).join("[REDACTED]"); return safe; }
    if (Array.isArray(value)) return value.map(scrub);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, scrub(item)]));
    return value;
  };
  // Preserve structural decisions when an env value happens to be "BLOCKED".
  return { ...report, checks: report.checks.map((check) => ({ ...check, expected: scrub(check.expected), observed: scrub(check.observed), nextAction: scrub(check.nextAction) as string, severityRationale: scrub(check.severityRationale) as string })) };
}
export function exitCode(report: Report): number {
  if (report.summary.ERROR || report.gate.status === "INDETERMINATE") return 3;
  return report.gate.status === "BLOCKED" ? 1 : 0;
}
export function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
export function renderHtml(report: Report): string {
  const e = escapeHtml; const json = (value: unknown): string => e(JSON.stringify(value, null, 2));
  const badge = (status: Status): string => status === "FAIL" || status === "ERROR" ? "bad" : status === "WARN" ? "warn" : status === "PASS" ? "pass" : "neutral";
  const rows = report.checks.map((check) => `<article class="check"><div class="check-heading"><h3>${e(check.id)}</h3><span class="status ${badge(check.status)}">${e(check.status)}</span></div><p class="provenance">${e(check.engine)} ${e(check.version)} · Execution: ${e(check.execution)} · ${e(check.durationMs)} ms</p><details${check.status === "FAIL" || check.status === "ERROR" ? " open" : ""}><summary>Evidence and next action</summary><dl><dt>Expected</dt><dd><pre>${json(check.expected)}</pre></dd><dt>Observed</dt><dd><pre>${json(check.observed)}</pre></dd><dt>Next action</dt><dd>${e(check.nextAction)}</dd><dt>Severity</dt><dd>${e(check.severity)}. ${e(check.severityRationale)}</dd></dl></details></article>`).join("");
  const routeNotice = report.target.routesIncluded ? `<p class="route-warning"><strong>Local diagnostics only:</strong> optional redacted path hints are enabled. Conservative redaction does not guarantee complete anonymity; review this report before sharing or committing.</p>` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>ShipReady release checklist</title><style>
  :root{color-scheme:light;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#163245;background:#edf3f6;font-size:16px}*{box-sizing:border-box}body{margin:0}.page{max-width:1120px;margin:auto;padding:40px 28px 72px}header{background:#153e59;color:white;padding:32px;border-radius:12px 12px 0 0}h1{font-size:2.2rem;line-height:1.15;margin:0 0 16px;letter-spacing:-.04em}h2{font-size:1.3rem;margin:28px 0 16px}h3{font-size:1.05rem;margin:0}p{max-width:75ch;line-height:1.6}header p{color:#e1eef6;margin-bottom:0}.gate{display:flex;gap:18px;align-items:center;flex-wrap:wrap}.gate strong{font-size:1.5rem}.stats{background:white;padding:20px 32px;display:flex;gap:24px;flex-wrap:wrap;border-bottom:3px solid #a4c8dd}.route-warning{background:#fff0c4;color:#6b4900;padding:12px 32px;margin:0;border-bottom:1px solid #e6c675;font-size:.9rem}.layout{display:grid;grid-template-columns:minmax(0,2fr) minmax(240px,1fr);gap:28px}main{min-width:0}.check{background:white;border:1px solid #cfdee7;border-radius:8px;padding:20px;margin-bottom:12px}.check-heading{display:flex;gap:12px;align-items:center;justify-content:space-between}.status{font-weight:700;font-size:.85rem;padding:6px 10px;border-radius:4px;white-space:nowrap}.pass{background:#ddf3e4;color:#14532d}.bad{background:#f9dfe0;color:#8d1825}.warn{background:#fff0c4;color:#6b4900}.neutral{background:#dfedf4;color:#214d64}.provenance{font-size:.85rem;color:#466273;margin:10px 0}summary{cursor:pointer;padding:6px 0;color:#16587b}summary:focus-visible{outline:3px solid #b35a00;outline-offset:3px}dl{margin:12px 0 0}dt{font-weight:700;margin-top:16px}dd{margin:6px 0;line-height:1.5}pre{font-family:Consolas,monospace;font-size:.8rem;white-space:pre-wrap;overflow-wrap:anywhere;background:#f3f7f9;padding:12px;border-radius:4px}aside{min-width:0}aside section{margin-bottom:24px}ul{padding-left:20px}li{line-height:1.6;margin-bottom:10px}footer{margin-top:24px;color:#466273;font-size:.85rem}@media(max-width:740px){.page{padding:16px 12px 40px}.layout{grid-template-columns:1fr}header{padding:24px}.stats{padding:18px;gap:14px}.route-warning{padding:12px 18px}.check{padding:16px}.check-heading{align-items:flex-start}h1{font-size:1.8rem}}@media print{body{background:white}.page{max-width:none;padding:0}.layout{display:block}.check{break-inside:avoid}details{display:block}summary{display:none}}
  </style></head><body><div class="page"><header><h1>ShipReady release checklist</h1><div class="gate"><strong>Gate: ${e(report.gate.status)}</strong><span>${e(report.target.origin)}</span></div><p>A gate applies to the checks below. It does not certify security, complete functionality, or production readiness.</p></header><div class="layout"><main><div class="stats" aria-label="Check summary counts">${Object.entries(report.summary).map(([status, count]) => `<span><b>${count}</b> ${e(status)}</span>`).join("")}<span>${Math.round(report.durationMs / 100) / 10}s elapsed</span></div>${routeNotice}<section aria-label="Check results"><h2>Check results</h2>${rows}</section></main><aside aria-label="Gate rules and coverage"><section><h2>Gate rules</h2><p>FAIL blocks. Execution errors or missing required checks are indeterminate. Warnings ${report.gate.failOnWarnings ? "block" : "allow"} the gate.</p><pre>${json(report.gate)}</pre></section><section><h2>Coverage and limits</h2><pre>${json(report.coverage)}</pre></section><section><h2>Execution context</h2><pre>${json(report.tool)}</pre><p>Started ${e(report.startedAt)}</p></section></aside></div><footer>Offline report · Schema ${report.schemaVersion} · Reports contain the same checks and gate as report.json.</footer></div></body></html>`;
}
export function writeReports(report: Report, root: string, output: string): void {
  // Validate both destinations before writing either one.
  const json = ensureFileDestinationWithinRoot(root, path.join(output, "report.json"));
  const html = ensureFileDestinationWithinRoot(root, path.join(output, "report.html"));
  writeFileSync(json, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  writeFileSync(html, renderHtml(report), { mode: 0o600 });
}
