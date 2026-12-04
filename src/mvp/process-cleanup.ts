import { spawn, type ChildProcess } from "node:child_process";
import type { BrowserServer } from "playwright";
import { waitForChildClose, withTimeout } from "../sr001/run-controls.js";

const BROWSER_FORCE_KILL_TIMEOUT_MS = 4_000;

export function childHasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

export async function forceStopBrowser(server: BrowserServer, child: ChildProcess): Promise<void> {
  try {
    await withTimeout(server.kill(), BROWSER_FORCE_KILL_TIMEOUT_MS, "Playwright browser forced shutdown");
  } catch {
    // Fall through to a bounded operating-system process-tree stop below.
  }
  if (childHasExited(child)) return;

  if (process.platform === "win32" && child.pid) {
    let killer: ChildProcess | undefined;
    try {
      killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      await waitForChildClose(killer, BROWSER_FORCE_KILL_TIMEOUT_MS, "Playwright browser process-tree shutdown");
    } catch {
      try { killer?.kill(); } catch { /* The direct child fallback below remains available. */ }
      if (killer && !childHasExited(killer)) {
        try { await waitForChildClose(killer, 1_000, "Playwright browser shutdown helper exit"); } catch { /* Best effort reap. */ }
      }
    }
  }

  if (!childHasExited(child)) {
    try { child.kill("SIGKILL"); } catch { /* The caller records cleanup as incomplete if it remains alive. */ }
  }
  try {
    await waitForChildClose(child, BROWSER_FORCE_KILL_TIMEOUT_MS, "Playwright browser process exit");
  } catch {
    // The process status is checked by the caller.
  }
}
