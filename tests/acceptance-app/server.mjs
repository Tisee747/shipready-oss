import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

// Packaged CLI fixture with external assets, CSP, CSRF-protected login and server-side sessions.
export const credentials = { email: 'builder@example.test', password: 'ACCEPTANCE_DUMMY_PASSWORD_20261116' };
export async function startApplication() {
  const sessions = new Set(); const counts = new Map(); const sessionValues = [];
  let upgrades = 0;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    counts.set(`${req.method} ${url.pathname}`, (counts.get(`${req.method} ${url.pathname}`) ?? 0) + 1);
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cache-Control', 'no-store');
    const send = (file, status = 200) => { res.statusCode = status; res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(readFileSync(new URL(`./public/${file}`, import.meta.url))); };
    const json = (body, status = 200) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
    const cookie = /(?:^|;\s*)acceptance-session=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
    const signedIn = sessions.has(cookie);
    if (url.pathname === '/auth/login' && req.method === 'POST') {
      let body = ''; for await (const chunk of req) { body += chunk; if (body.length > 4096) { json({ error: 'body bound' }, 413); return; } }
      let value; try { value = JSON.parse(body); } catch { json({ error: 'invalid input' }, 400); return; }
      if (req.headers['x-csrf-token'] !== 'ACCEPTANCE_CSRF_DUMMY') { json({ error: 'CSRF header missing' }, 403); return; }
      if (value.email !== credentials.email || value.password !== credentials.password) { json({ error: 'invalid dummy credentials' }, 401); return; }
      const session = randomUUID(); sessions.add(session); sessionValues.push(session);
      res.setHeader('Set-Cookie', `acceptance-session=${session}; Path=/; HttpOnly; SameSite=Lax`);
      json({ ok: true }); return;
    }
    if (url.pathname === '/api/status') { json({ ok: true }); return; }
    if (url.pathname === '/api/projects') { json(signedIn ? [{ name: 'Launch rehearsal', id: 'demo' }] : { error: 'login required' }, signedIn ? 200 : 401); return; }
    if (url.pathname === '/workspace' || url.pathname === '/projects/demo') {
      if (!signedIn) { res.writeHead(302, { Location: '/login' }); res.end(); return; }
      send(url.pathname === '/workspace' ? 'dashboard.html' : 'project.html'); return;
    }
    if (url.pathname === '/assets/app.js' || url.pathname === '/assets/styles.css') {
      res.setHeader('Content-Type', url.pathname.endsWith('.js') ? 'text/javascript' : 'text/css');
      res.end(readFileSync(new URL(`./public/${url.pathname.endsWith('.js') ? 'app.js' : 'styles.css'}`, import.meta.url))); return;
    }
    if (url.pathname === '/') { send('index.html'); return; }
    if (url.pathname === '/login' || url.pathname === '/broken-login') { send('login.html'); return; }
    if (url.pathname === '/errors') { send('errors.html'); return; }
    if (url.pathname === '/accessibility') { send('accessibility.html'); return; }
    if (url.pathname === '/slow') return;
    if (url.pathname === '/redirect') { res.writeHead(302, { Location: '/login' }); res.end(); return; }
    if (url.pathname === '/off-origin') { res.writeHead(302, { Location: url.searchParams.get('to') }); res.end(); return; }
    if (url.pathname === '/socket') { send('socket.html'); return; }
    if (url.pathname === '/assets/socket.js') { res.setHeader('Content-Type', 'text/javascript'); res.end('new WebSocket("ws://"+location.host+"/upgrade");'); return; }
    if (url.pathname === '/favicon.ico') { res.statusCode = 204; res.end(); return; }
    json({ error: 'missing route' }, 404);
  });
  server.on('upgrade', (_req, socket) => { upgrades += 1; socket.destroy(); });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { origin: `http://127.0.0.1:${server.address().port}`, counts, sessionValues, upgrades: () => upgrades, close: async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } };
}
