// Minimal JSON-over-HTTP helpers for the local facilitator and meter API (node:http only).
import http from 'node:http';
import { jsonSafe } from './encoding.mjs';

export function listen(handler, { port = 0, host = '127.0.0.1' } = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        let parsed = null;
        if (body) {
          try {
            parsed = JSON.parse(body);
          } catch {
            res.writeHead(400, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'invalid JSON body' }));
            return;
          }
        }
        const url = new URL(req.url, `http://${host}`);
        const out = await handler({ method: req.method, path: url.pathname, query: url.searchParams, headers: req.headers, body: parsed });
        res.writeHead(out.status || 200, { 'content-type': 'application/json', ...(out.headers || {}) });
        res.end(JSON.stringify(jsonSafe(out.body ?? {})));
      } catch (e) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: String((e && e.message) || e) }));
      }
    });
    server.once('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      resolve({
        server,
        host,
        port: addr.port,
        url: `http://${host}:${addr.port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

export async function postJson(url, body, headers = {}) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(jsonSafe(body)) });
  return { status: r.status, body: await r.json() };
}
