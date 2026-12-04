import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { verifyDirectoryWithinRoot } from "../sr001/workspace-paths.js";

export class InputError extends Error {}
export interface Step {
  action: "navigate" | "click" | "fill" | "assertUrl" | "assertVisible";
  path?: string;
  selector?: string;
  env?: string;
}
export interface Config {
  pages: string[];
  discover: boolean;
  checks: { axe: boolean; mobile: boolean; lighthouse: boolean };
  limits: { pages: number; requests: number; durationMs: number; stepMs: number; requestsPerSecond: number; settleMs: number };
  flows: { steps: Step[] }[];
  actions: { testEnvironment: boolean; allow: boolean; writePaths: string[] };
  ignoreConsole: string[];
  gate: { required: string[]; failOnWarnings: boolean };
  diagnostics: { includeRedactedPaths: boolean };
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InputError("config objects must be JSON objects");
  return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, allowed: string[]): void {
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw new InputError("config contains an unknown field");
}
function text(value: unknown, max = 500): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u001f]/.test(value)) throw new InputError("config string is empty, too long, or contains control characters");
  return value;
}
function bool(value: unknown, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new InputError("config flags must be booleans");
  return value;
}
function integer(value: unknown, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new InputError("config limit is outside its supported range");
  return value;
}
function list(value: unknown, fallback: unknown[], max: number): unknown[] {
  if (value === undefined) return fallback;
  if (!Array.isArray(value) || value.length > max) throw new InputError("config array exceeds its supported size");
  return value;
}
export function targetUrl(input: string): URL {
  let url: URL;
  try { url = new URL(input); } catch { throw new InputError("target must be an absolute HTTP loopback URL"); }
  if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.username || url.password) {
    throw new InputError("only HTTP localhost, 127.0.0.1, or [::1] URLs without credentials are supported");
  }
  return url;
}
export function routePath(value: unknown): string {
  const route = text(value);
  if (!route.startsWith("/") || route.startsWith("//") || route.includes("\\")) throw new InputError("page and flow paths must begin with a single slash");
  const parsed = new URL(route, "http://127.0.0.1");
  if (parsed.origin !== "http://127.0.0.1") throw new InputError("flow path leaves the target origin");
  return route;
}
export function parseConfig(input: unknown = {}): Config {
  const raw = object(input);
  keys(raw, ["pages", "discover", "checks", "limits", "flows", "actions", "ignoreConsole", "gate", "diagnostics"]);
  const checks = object(raw.checks ?? {}); keys(checks, ["axe", "mobile", "lighthouse"]);
  const limits = object(raw.limits ?? {}); keys(limits, ["pages", "requests", "durationMs", "stepMs", "requestsPerSecond", "settleMs"]);
  const actions = object(raw.actions ?? {}); keys(actions, ["testEnvironment", "allow", "writePaths"]);
  const gate = object(raw.gate ?? {}); keys(gate, ["required", "failOnWarnings"]);
  const diagnostics = object(raw.diagnostics ?? {}); keys(diagnostics, ["includeRedactedPaths"]);
  const config: Config = {
    pages: list(raw.pages, [], 10).map(routePath), discover: bool(raw.discover, false),
    checks: { axe: bool(checks.axe, true), mobile: bool(checks.mobile, true), lighthouse: bool(checks.lighthouse, false) },
    limits: { pages: integer(limits.pages, 5, 1, 10), requests: integer(limits.requests, 100, 1, 500), durationMs: integer(limits.durationMs, 60_000, 1000, 120_000), stepMs: integer(limits.stepMs, 3000, 100, 10_000), requestsPerSecond: integer(limits.requestsPerSecond, 20, 1, 50), settleMs: integer(limits.settleMs, 250, 0, 5_000) },
    actions: { testEnvironment: bool(actions.testEnvironment, false), allow: bool(actions.allow, false), writePaths: list(actions.writePaths, [], 20).map(routePath) },
    flows: [], ignoreConsole: list(raw.ignoreConsole, [], 20).map((value) => text(value, 100)),
    gate: { required: list(gate.required, [], 100).map((value) => {
      const id = text(value, 100);
      if (!/^(page\.[1-9][0-9]*\.(health|security|axe|mobile)|flow\.[1-9][0-9]*|lighthouse|scope|browser\.cleanup)$/.test(id)) throw new InputError("gate required check ID is invalid");
      return id;
    }), failOnWarnings: bool(gate.failOnWarnings, false) },
    diagnostics: { includeRedactedPaths: bool(diagnostics.includeRedactedPaths, false) },
  };
  config.flows = list(raw.flows, [], 5).map((item) => {
    const flow = object(item); keys(flow, ["steps"]);
    const steps = list(flow.steps, [], 30).map((item): Step => {
      const step = object(item);
      const action = step.action;
      if (action === "navigate" || action === "assertUrl") { keys(step, ["action", "path"]); return { action, path: routePath(step.path) }; }
      if (action === "assertVisible" || action === "click") { keys(step, ["action", "selector"]); return { action, selector: text(step.selector, 300) }; }
      if (action === "fill") {
        keys(step, ["action", "selector", "env"]);
        const env = text(step.env, 100);
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(env)) throw new InputError("fill requires a valid environment variable name");
        return { action, selector: text(step.selector, 300), env };
      }
      throw new InputError("unsupported flow action");
    });
    if (!steps.length || steps[0].action !== "navigate" || !steps.some((s) => s.action === "assertUrl" || s.action === "assertVisible")) throw new InputError("each flow must start with navigate and contain an assertion");
    if (steps.some((s) => s.action === "click" || s.action === "fill") && (!config.actions.allow || !config.actions.testEnvironment)) throw new InputError("click/fill requires actions.allow and actions.testEnvironment consent");
    return { steps };
  });
  if (config.pages.length > config.limits.pages) throw new InputError("configured pages exceed the page limit");
  if (config.actions.writePaths.some((p) => new URL(p, "http://127.0.0.1").search || new URL(p, "http://127.0.0.1").hash)) throw new InputError("writePaths accepts exact pathnames only");
  return config;
}
export function validateEnvironment(config: Config): void {
  for (const flow of config.flows) for (const step of flow.steps) {
    if (step.env && (!process.env[step.env] || process.env[step.env]!.length > 4096)) throw new InputError("a flow environment input is missing or exceeds 4096 characters; values are omitted");
  }
}
export function readConfig(file: string, root = realpathSync(process.cwd())): Config {
  try {
    const resolved = path.resolve(root, file);
    verifyDirectoryWithinRoot(root, path.dirname(resolved));
    const stat = lstatSync(resolved);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1 || stat.size > 64 * 1024) throw new Error();
    return parseConfig(JSON.parse(readFileSync(resolved, "utf8")));
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError("config must be valid JSON, at most 64 KiB, inside the working directory without symlinks or hard links");
  }
}
