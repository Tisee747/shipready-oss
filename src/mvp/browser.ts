import { chromium, type Browser, type BrowserServer, type BrowserContext } from "playwright";
import { withTimeout } from "../sr001/run-controls.js";
import { forceStopBrowser } from "./process-cleanup.js";
import { accessSync, constants } from "node:fs";
import type { Network } from "./network.js";

export const BROWSER_FLAGS = ["--no-proxy-server", "--host-resolver-rules=MAP localhost 127.0.0.1, EXCLUDE 127.0.0.1, EXCLUDE ::1, MAP * ~NOTFOUND", "--disable-background-networking", "--disable-component-update", "--no-first-run", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-features=WebTransport,Prerender2,SpeculationRulesPrefetch"];
export async function launchBrowser(remoteDebug = false): Promise<{ server: BrowserServer; browser: Browser }> {
  // Playwright allocates temporary directories before checking this path.
  // Fail first when the full Chromium installation is absent. Partial/corrupt
  // installations and abrupt termination still require normal cleanup handling.
  accessSync(chromium.executablePath(), constants.R_OK);
  const server = await chromium.launchServer({ headless: true, host: "127.0.0.1", timeout: 8000, args: [...BROWSER_FLAGS, ...(remoteDebug ? ["--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1"] : [])], handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
  try { return { server, browser: await chromium.connect(server.wsEndpoint(), { timeout: 8000 }) }; }
  catch (error) { await closeBrowser(server); throw error; }
}
export async function closeBrowser(server: BrowserServer): Promise<boolean> {
  const child = server.process();
  try { await withTimeout(server.close(), 4000, "browser close"); } catch { await forceStopBrowser(server, child); }
  return child.exitCode !== null || child.signalCode !== null;
}
export async function contextFor(browser: Browser, network: Network, actions: boolean): Promise<BrowserContext> {
  const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false, viewport: { width: 1280, height: 800 } });
  try {
    await network.install(context, actions);
    // Additional best-effort browser transport restrictions. Not a network sandbox.
    await context.addInitScript(() => {
      for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "WebTransport"]) {
        try { Object.defineProperty(globalThis, name, { value: undefined, writable: false, configurable: false }); } catch { /* Unsupported globals remain outside verified coverage. */ }
      }
    });
    context.on("page", (page) => {
      page.on("dialog", (dialog) => { void dialog.dismiss().catch(() => undefined); });
      page.on("download", (download) => { void download.cancel().catch(() => undefined); });
      // A flow owns one page. Popups are not part of the declared journey.
      if (context.pages().length > 1) void page.close().catch(() => undefined);
    });
    return context;
  } catch (error) { await context.close(); throw error; }
}
