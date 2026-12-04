import { fork, spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { waitForChildClose } from "../sr001/run-controls.js";
import type { Config } from "./config.js";
import { childHasExited } from "./process-cleanup.js";
import type { Check } from "./report.js";

async function stopWorker(child: ChildProcess): Promise<void> {
  if (!child.pid || childHasExited(child)) return;
  if (process.platform === "win32") {
    const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    try {
      await waitForChildClose(killer, 3000, "Lighthouse worker tree shutdown");
      if (killer.exitCode === 0) return;
    } catch {
      killer.kill();
    }
  } else {
    try {
      process.kill(-child.pid, "SIGKILL");
      return;
    } catch { /* Fall back to the worker itself. */ }
  }
  if (!childHasExited(child)) child.kill("SIGKILL");
}

export async function checkLighthouse(target: URL, config: Config, requests: number, remainingMs: number): Promise<Check> {
  const started = Date.now();
  const base: Check = { id: "lighthouse", engine: "lighthouse", status: "ERROR", execution: "ERROR", expected: "Optional performance, SEO and best-practices measurement completes", observed: "Lighthouse unavailable, timed out or exceeded scope", nextAction: "Install optional audit dependencies; inspect local setup and increase bounds if appropriate. Measurements are scoped to mediated loopback traffic and vary by environment.", durationMs: 0, severity: "none", severityRationale: "Execution failure does not establish a target vulnerability." };
  if (requests <= 0 || remainingMs <= 0) return { ...base, observed: "No remaining request/time budget" };

  // Playwright creates its own profile and artifacts under the worker's temp root.
  // The parent owns this directory so a killed worker cannot skip its cleanup.
  let workerTemp: string;
  try {
    workerTemp = await mkdtemp(path.join(await realpath(tmpdir()), "shipready-lighthouse-"));
  } catch {
    return { ...base, observed: "Lighthouse temporary directory could not be created", durationMs: Date.now() - started };
  }

  let result: Check = base;
  let worker: ChildProcess | undefined;
  const budget = Math.min(remainingMs, 60_000) - (Date.now() - started);
  if (budget > 0) {
    try {
      const child = worker = fork(fileURLToPath(new URL("./lighthouse-worker.js", import.meta.url)), [], {
        cwd: process.cwd(),
        env: { ...process.env, TEMP: workerTemp, TMP: workerTemp, TMPDIR: workerTemp },
        stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true, detached: process.platform !== "win32", execArgv: [],
      });
      let message: Check | undefined;
      let stopping: Promise<void> | undefined;
      await new Promise<void>((resolve) => {
        let fallback: NodeJS.Timeout | undefined;
        const finish = (): void => { clearTimeout(timer); clearTimeout(fallback); resolve(); };
        const kill = (): void => {
          if (stopping) return;
          stopping = stopWorker(child).catch(() => { child.kill("SIGKILL"); });
          fallback = setTimeout(finish, 4000);
        };
        const timer = setTimeout(kill, budget);
        child.once("error", finish);
        child.once("close", finish);
        child.on("message", (value: unknown) => {
          if (value && typeof value === "object" && (value as Check).id === "lighthouse") message = value as Check;
        });
        child.send({ url: target.href, config: { ...config, flows: [], actions: { allow: false, testEnvironment: false, writePaths: [] }, limits: { ...config.limits, requests, durationMs: budget } } }, (error) => { if (error) kill(); });
      });
      await stopping;
      if (!stopping && child.exitCode === 0 && message) result = message;
    } catch { /* Keep the sanitized execution failure. */ }
  }
  if (worker?.pid && !childHasExited(worker)) {
    return { ...base, observed: "Lighthouse worker shutdown could not be verified", durationMs: Date.now() - started };
  }
  try {
    await rm(workerTemp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    result = { ...base, observed: "Lighthouse temporary data could not be removed" };
  }
  return { ...result, durationMs: Date.now() - started };
}
