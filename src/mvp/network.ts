import { request, type ClientRequest, type IncomingHttpHeaders } from "node:http";
import { gunzipSync, inflateSync, brotliDecompressSync } from "node:zlib";
import { errors, type BrowserContext, type Page, type Request } from "playwright";
import type { Config } from "./config.js";

const MAX_BYTES = 2 * 1024 * 1024;
class PolicyError extends Error {}
export interface ResponseData { status: number; html: boolean; headers: Record<string, string>; body: Buffer; headerPresence: Record<string, boolean>; cookies: { count: number; missingSecure: number; missingHttpOnly: number; missingSameSite: number } }
function isMainFrameNavigation(req: Request): boolean {
  try {
    return req.isNavigationRequest() && req.frame() === req.frame().page().mainFrame();
  } catch {
    return false;
  }
}
export class Network {
  stats = { attempted: 0, dispatched: 0, blockedOrigin: 0, blockedMainFrameOrigin: 0, blockedMethod: 0, blockedWebSockets: 0, blockedRedirects: 0, redirects: 0, navigationTimeouts: 0, failed: 0, httpErrors: 0, serverErrors: 0, limitReached: false };
  active = new Set<ClientRequest>();
  responses: ResponseData[] = [];
  httpErrorStatuses: number[] = [];
  cookieStats = { count: 0, missingSecure: 0, missingHttpOnly: 0, missingSameSite: 0 };
  private queue: Promise<unknown> = Promise.resolve();
  private nextAt = 0;
  private stopped = false;
  private redirectTargets = new Map<Page, string[]>();
  private policyBlockedPages = new WeakSet<Page>();
  private activeNavigations = new WeakSet<Page>();
  private policyAbortedUrls = new WeakMap<Page, Set<string>>();
  private loopbackHost: "127.0.0.1" | "::1" | undefined;
  constructor(readonly target: URL, readonly config: Config, readonly deadline: number) {}
  stop(): void { this.stopped = true; for (const req of this.active) req.destroy(); }
  allowed(url: URL): boolean { return url.protocol === "http:" && url.origin === this.target.origin && !url.username && !url.password; }
  wasPolicyAborted(page: Page, url: string): boolean { return Boolean(url && this.policyAbortedUrls.get(page)?.has(url)); }
  async navigate(page: Page, url: string): Promise<number> {
    this.policyBlockedPages.delete(page);
    this.redirectTargets.delete(page);
    this.activeNavigations.add(page);
    try {
      const response = await page.goto(url, { waitUntil: "load" });
      if (!response) throw new Error("No navigation response");
      const targets = this.redirectTargets.get(page) ?? [];
      while (targets.length) {
        const target = targets.shift()!;
        await page.waitForURL(target, { waitUntil: "load", timeout: this.config.limits.stepMs });
      }
      return this.responses.at(-1)?.status ?? response.status();
    } catch (error) {
      if (error instanceof errors.TimeoutError && !this.policyBlockedPages.has(page)) this.stats.navigationTimeouts += 1;
      throw error;
    } finally {
      this.activeNavigations.delete(page);
      this.redirectTargets.delete(page);
    }
  }
  async fetch(url: URL, method = "GET", headers: Record<string, string> = {}, body: Buffer | null = null, actions = false): Promise<ResponseData> {
    this.stats.attempted += 1;
    if (this.stats.attempted > this.config.limits.requests) { this.stats.limitReached = true; throw new Error("limit"); }
    if (!this.allowed(url)) { this.stats.blockedOrigin += 1; throw new PolicyError("scope"); }
    if (body && body.length > 64 * 1024) { this.stats.blockedMethod += 1; throw new PolicyError("request body limit"); }
    if (method !== "GET" && method !== "HEAD" && !(actions && this.config.actions.allow && this.config.actions.testEnvironment && ["POST", "PUT", "PATCH", "DELETE"].includes(method) && this.config.actions.writePaths.includes(url.pathname))) {
      this.stats.blockedMethod += 1; throw new PolicyError("method");
    }
    const operation = this.queue.then(async () => {
      if (this.stopped || Date.now() >= this.deadline) throw new Error("deadline");
      const wait = Math.max(0, this.nextAt - Date.now());
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      if (this.stopped || Date.now() >= this.deadline) throw new Error("deadline");
      this.nextAt = Date.now() + Math.ceil(1000 / this.config.limits.requestsPerSecond);
      this.stats.dispatched += 1;
      return this.request(url, method, headers, body);
    });
    this.queue = operation.catch(() => undefined);
    return operation;
  }
  private request(url: URL, method: string, inputHeaders: Record<string, string>, body: Buffer | null): Promise<ResponseData> {
    if (body && body.length > MAX_BYTES) return Promise.reject(new Error("body limit"));
    const headers: Record<string, string> = { Host: this.target.host, "accept-encoding": "identity", "user-agent": "ShipReady/0.2 localhost audit" };
    // Preserve end-to-end application headers (e.g. CSRF tokens). Transport,
    // proxy and authority headers remain controlled by this direct client.
    const connectionHeaders = new Set((inputHeaders.connection ?? "").toLowerCase().split(",").map(value => value.trim()));
    const excluded = new Set(["host", "content-length", "accept-encoding", "connection", "keep-alive", "transfer-encoding", "te", "trailer", "upgrade", "proxy-authorization", "proxy-authenticate", "proxy-connection"]);
    for (const [name, value] of Object.entries(inputHeaders)) if (!excluded.has(name.toLowerCase()) && !connectionHeaders.has(name.toLowerCase())) headers[name] = value;
    if (body) headers["content-length"] = String(body.length);

    const attempt = (connectHost: "127.0.0.1" | "::1", allowFallback: boolean): Promise<ResponseData> => new Promise((resolve, reject) => {
      let settled = false;
      const req = request({ hostname: connectHost, port: this.target.port || 80, path: `${url.pathname}${url.search}`, method, headers, agent: false }, (res) => {
        if (this.target.hostname === "localhost" && !this.loopbackHost) this.loopbackHost = connectHost;
        const chunks: Buffer[] = []; let bytes = 0;
        res.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > MAX_BYTES) { fail(false); res.destroy(); } else chunks.push(chunk);
        });
        res.once("aborted", () => fail(false)); res.once("error", () => fail(false));
        res.once("end", () => {
          if (settled) return;
          try {
            let responseBody = Buffer.concat(chunks);
            const encoding = res.headers["content-encoding"]?.toLowerCase();
            if (encoding === "gzip") responseBody = gunzipSync(responseBody, { maxOutputLength: MAX_BYTES });
            else if (encoding === "deflate") responseBody = inflateSync(responseBody, { maxOutputLength: MAX_BYTES });
            else if (encoding === "br") responseBody = brotliDecompressSync(responseBody, { maxOutputLength: MAX_BYTES });
            else if (encoding && encoding !== "identity") throw new Error("encoding");
            const observation = summarizeHeaders(res.headers);
            for (const key of ["count", "missingSecure", "missingHttpOnly", "missingSameSite"] as const) this.cookieStats[key] += observation.cookies[key];
            const outputHeaders: Record<string, string> = {};
            // Preserve browser semantics in memory. No raw header or body reaches reports.
            for (const [name, value] of Object.entries(res.headers)) {
              if (["content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive", "content-disposition"].includes(name) || value === undefined) continue;
              outputHeaders[name] = Array.isArray(value) ? value.join("\n") : String(value);
            }
            const data: ResponseData = { status: res.statusCode ?? 0, html: /^(text\/html|application\/xhtml\+xml)(;|$)/i.test(res.headers["content-type"] ?? ""), headers: outputHeaders, body: responseBody, ...observation };
            if (data.status >= 400) {
              this.stats.httpErrors += 1;
              if (data.status >= 500) this.stats.serverErrors += 1;
              if (this.httpErrorStatuses.length < 1000) this.httpErrorStatuses.push(data.status);
            }
            // Retain only a bounded latest-document/header view; asset bodies stay transient.
            settled = true; clearTimeout(timer); this.active.delete(req); resolve(data);
          } catch { fail(false); }
        });
      });
      const fail = (canFallback = false): void => {
        if (settled) return;
        settled = true; clearTimeout(timer); this.active.delete(req); req.destroy();
        if (canFallback) { void attempt("::1", false).then(resolve, reject); return; }
        this.stats.failed += 1; reject(new Error("HTTP request failed or exceeded a bound"));
      };
      const timer = setTimeout(() => fail(false), Math.max(1, Math.min(this.config.limits.stepMs, this.deadline - Date.now())));
      this.active.add(req);
      req.once("error", (err: NodeJS.ErrnoException) => {
        const shouldFallback = allowFallback && err.code === "ECONNREFUSED" && !this.stopped && Date.now() < this.deadline;
        fail(shouldFallback);
      });
      req.end(body ?? undefined);
    });

    const initialHost: "127.0.0.1" | "::1" = this.target.hostname === "[::1]" ? "::1" : (this.loopbackHost ?? "127.0.0.1");
    const canFallback = this.target.hostname === "localhost" && !this.loopbackHost;
    return attempt(initialHost, canFallback);
  }
  async install(context: BrowserContext, actions: boolean): Promise<void> {
    await context.routeWebSocket("**/*", (socket) => {
      this.stats.attempted += 1; this.stats.blockedWebSockets += 1; socket.close();
      if (this.stats.attempted > this.config.limits.requests) { this.stats.limitReached = true; for (const page of context.pages()) void page.close().catch(() => undefined); }
    });
    await context.route("**/*", async (route) => {
      try {
        const req = route.request();
        const mainNavigation = isMainFrameNavigation(req);
        const response = await this.fetch(new URL(req.url()), req.method(), await req.allHeaders(), req.postDataBuffer(), actions);
        if (mainNavigation) this.responses.push({ ...response, body: Buffer.alloc(0), headers: {} });
        // A fulfilled HTTP redirect can bypass later route interceptions.
        // Validate it here, then initiate a fresh intercepted document navigation.
        if (response.status >= 300 && response.status < 400 && response.status !== 304) {
          const location = response.headers.location;
          let next: URL;
          try { next = new URL(location, req.url()); if (!location || !this.allowed(next)) throw new Error(); }
          catch { this.stats.blockedOrigin += 1; this.stats.blockedRedirects += 1; throw new PolicyError("redirect scope"); }
          this.stats.redirects += 1;
          if (this.stats.redirects > 10) { this.stats.limitReached = true; throw new Error("redirect limit"); }
          if (!mainNavigation) { this.stats.blockedRedirects += 1; throw new PolicyError("subresource redirect unsupported"); }
          if ([307, 308].includes(response.status) && !["GET", "HEAD"].includes(req.method())) { this.stats.blockedRedirects += 1; throw new PolicyError("write-preserving document redirect unsupported"); }
          const page = req.frame().page();
          if (this.activeNavigations.has(page)) {
            const targets = this.redirectTargets.get(page) ?? [];
            targets.push(next.href); this.redirectTargets.set(page, targets);
          }
          const headers: Record<string, string> = { "content-type": "text/html; charset=utf-8" };
          if (response.headers["set-cookie"]) headers["set-cookie"] = response.headers["set-cookie"];
          const destination = JSON.stringify(next.href).replace(/</g, "\\u003c");
          await route.fulfill({ status: 200, headers, body: `<!doctype html><html><head><script>location.replace(${destination})</script></head><body></body></html>` });
          return;
        }
        await route.fulfill({ status: response.status, headers: response.headers, body: response.body });
      } catch (error) {
        if (error instanceof PolicyError) {
          const req = route.request();
          const mainNavigation = isMainFrameNavigation(req);
          let page: Page | undefined;
          try { page = req.frame().page(); } catch { /* No owning page for this request. */ }
          if (page) {
            let urls = this.policyAbortedUrls.get(page);
            if (!urls) { urls = new Set(); this.policyAbortedUrls.set(page, urls); }
            if (urls.size < 500) urls.add(req.url());
            if (mainNavigation) this.policyBlockedPages.add(page);
          }
          if (mainNavigation && (error.message === "scope" || error.message === "redirect scope")) {
            this.stats.blockedMainFrameOrigin += 1;
          }
        }
        await route.abort("blockedbyclient").catch(() => undefined);
        if (this.stats.limitReached) for (const page of context.pages()) void page.close().catch(() => undefined);
      }
    });
  }
}
export function summarizeHeaders(headers: IncomingHttpHeaders): Pick<ResponseData, "headerPresence" | "cookies"> {
  const headerPresence = Object.fromEntries(["content-security-policy", "x-content-type-options", "referrer-policy", "x-frame-options"].map((name) => [name, Boolean(headers[name])]));
  const cookies = { count: 0, missingSecure: 0, missingHttpOnly: 0, missingSameSite: 0 };
  for (const cookie of headers["set-cookie"] ?? []) {
    const attrs = cookie.split(";").slice(1).map((part) => part.trim().toLowerCase());
    cookies.count += 1;
    if (!attrs.includes("secure")) cookies.missingSecure += 1;
    if (!attrs.includes("httponly")) cookies.missingHttpOnly += 1;
    if (!attrs.some((a) => /^samesite=(strict|lax|none)$/.test(a))) cookies.missingSameSite += 1;
  }
  return { headerPresence, cookies };
}
