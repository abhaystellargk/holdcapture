// Minimal JSON-over-HTTP helpers for the local facilitator and meter API (node:http only).
import http from 'node:http';
import { jsonSafe } from './encoding.mjs';

export function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        const url = new URL(req.url, 'http://127.0.0.1');
        const out = await handler({ method: req.method, path: url.pathname, query: url.searchParams, headers: req.headers, body: body ? JSON.parse(body) : null });
        res.writeHead(out.status || 200, { 'content-type': 'application/json', ...(out.headers || {}) });
        res.end(JSON.stringify(jsonSafe(out.body ?? {})));
      } catch (e) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: String(e && e.message || e) }));
      }
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, url: 'http://127.0.0.1:' + server.address().port, close: () => new Promise((r) => server.close(r)) }));
  });
}

export async function postJson(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(jsonSafe(body)) });
  return { status: r.status, body: await r.json() };
}
