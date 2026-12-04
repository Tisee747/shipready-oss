import { createServer } from "node:http";
import { gzipSync } from "node:zlib";

export const FAKE_USER = "SR003_DUMMY_USER_7831";
export const FAKE_PASSWORD = "SR003_DUMMY_PASSWORD_7831";
export const FAKE_SESSION = "SR003_SESSION_MUST_NOT_APPEAR_7831";
const html = (body: string, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="Controlled ShipReady test fixture"><title>ShipReady local fixture</title><style>body{font-family:Arial,sans-serif;color:#162e3c;background:#fff;margin:24px}label{display:block}input,button{padding:10px;margin:6px}main{max-width:800px}</style></head><body><main>${body}</main>${script}</body></html>`;
export async function startMvpFixture() {
  const counts = new Map<string, number>(); let upgrades = 0;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    counts.set(`${req.method} ${url.pathname}`, (counts.get(`${req.method} ${url.pathname}`) ?? 0) + 1);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("Referrer-Policy", "no-referrer"); res.setHeader("X-Frame-Options", "DENY");
    const send = (body: string, script = "", status = 200) => { res.statusCode = status; res.end(html(body, script)); };
    if (url.pathname === "/api/login" && req.method === "POST") {
      let body = ""; for await (const chunk of req) { body += chunk; if (body.length > 4096) { res.statusCode = 413; res.end(); return; } }
      let valid = false;
      try { const data = JSON.parse(body); valid = data.username === FAKE_USER && data.password === FAKE_PASSWORD; } catch { /* Invalid dummy input. */ }
      res.setHeader("Content-Type", "application/json");
      if (valid) res.setHeader("Set-Cookie", `fixture-session=${FAKE_SESSION}; HttpOnly; SameSite=Lax; Path=/`);
      res.statusCode = valid ? 200 : 401; res.end(JSON.stringify({ ok: valid })); return;
    }
    if (url.pathname === "/login") {
      send('<h1>Sign in to the fixture</h1><form id="login"><label for="username">User name</label><input id="username" autocomplete="username"><label for="password">Password</label><input id="password" type="password" autocomplete="current-password"><button type="submit">Sign in</button></form><p id="message" role="status"></p>', `<script>document.querySelector('#login').onsubmit=async e=>{e.preventDefault();const r=await fetch('/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:document.querySelector('#username').value,password:document.querySelector('#password').value})});if(r.ok)location.href='/dashboard';else document.querySelector('#message').textContent='Denied';};</script>`); return;
    }
    if (url.pathname === "/dashboard") { send(req.headers.cookie?.includes(FAKE_SESSION) ? '<h1 id="dashboard">Dashboard</h1>' : '<h1>Denied</h1>', "", req.headers.cookie?.includes(FAKE_SESSION) ? 200 : 401); return; }
    if (url.pathname === "/bad") { send('<h1>Broken fixture</h1><button></button><div style="width:1800px">Overflow fixture</div><a href="/missing">Broken navigation</a>', '<script>console.error("SR003_CONSOLE_SECRET_7831");throw new Error("SR003_EXCEPTION_SECRET_7831");</script>'); return; }
    if (url.pathname === "/socket") { send('<h1>WebSocket fixture</h1>', '<script>new WebSocket("ws://"+location.host+"/upgrade");</script>'); return; }
    if (url.pathname === "/write") { send('<h1>Blocked write fixture</h1>', '<script>fetch("/api/write",{method:"POST",body:"secret"}).catch(()=>{});</script>'); return; }
    if (url.pathname === "/redirect") { res.writeHead(302, { Location: "/about" }); res.end(); return; }
    if (url.pathname === "/redirect-missing") { res.writeHead(302, { Location: "/missing" }); res.end(); return; }
    if (url.pathname === "/redirect-chain") { res.writeHead(302, { Location: `/cross-redirect${url.search}` }); res.end(); return; }
    if (url.pathname === "/cross-redirect") { res.writeHead(302, { Location: url.searchParams.get("to") ?? "http://127.0.0.1:1/" }); res.end(); return; }
    if (url.pathname === "/slow") return;
    if (url.pathname === "/json") { res.setHeader("Content-Type", "application/json"); res.end('{"private":"SR003_JSON_SECRET_7831"}'); return; }
    if (url.pathname === "/console") { send('<h1>Expected console fixture</h1>', '<script>console.error("SR003_IGNORED_SECRET_7831");</script>'); return; }
    if (url.pathname === "/spin") { send('<h1>Stalled browser fixture</h1>', '<script>while(true){}</script>'); return; }
    if (url.pathname === "/huge") { res.end("a".repeat(2 * 1024 * 1024 + 1)); return; }
    if (url.pathname === "/gzip") { res.setHeader("Content-Encoding", "gzip"); res.end(gzipSync(html("<h1>Compressed page</h1>"))); return; }
    if (url.pathname === "/assets") { send('<h1 id="loaded">Asset fixture</h1><script src="/app.js"></script>'); return; }
    if (url.pathname === "/app.js") { res.setHeader("Content-Type", "text/javascript"); res.end('document.querySelector("#loaded").textContent="Loaded";'); return; }
    if (url.pathname === "/") { send('<h1>ShipReady fixture</h1><p>Local positive example.</p><nav><a href="/about">About</a></nav>'); return; }
    if (url.pathname === "/about") { send('<h1>About the fixture</h1><p>Controlled local content.</p>'); return; }
    if (url.pathname === "/favicon.ico") { res.statusCode = 204; res.end(); return; }
    send("<h1>Not found</h1>", "", 404);
  });
  server.on("upgrade", (_req, socket) => { upgrades += 1; socket.destroy(); });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address(); if (!address || typeof address === "string") throw new Error("fixture bind failed");
  return { origin: `http://127.0.0.1:${address.port}`, counts, upgrades: () => upgrades, close: async () => { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); } };
}
