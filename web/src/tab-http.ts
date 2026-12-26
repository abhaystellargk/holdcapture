// Stands in for x402/http.mjs in the browser build (see vite.config.ts). The x402 agent, paid API and payment service then run
// unchanged in one tab: requests go from one to the other in memory, as the same JSON and headers, instead of over a network.
import { jsonSafe } from '../../x402/encoding.mjs';

type Answer = { status?: number; headers?: Record<string, string>; body?: any };
type Handler = (req: { method: string; path: string; query: URLSearchParams; headers: Record<string, string>; body: any }) => Promise<Answer>;
/** Sees every answer before the caller gets it, so the page can show each step as it happens. */
export type Watcher = (path: string, status: number, body: any) => Promise<void> | void;

const servers = new Map<string, Handler>();
let count = 0;
let watcher: Watcher | null = null;
export function watch(fn: Watcher | null) { watcher = fn; }

export async function listen(handler: Handler) {
  const url = 'http://tab-' + ++count + '.invalid'; // .invalid can never be a real host
  servers.set(url, handler);
  return { url, host: 'tab', port: count, close: async () => { servers.delete(url); } };
}

/** fetch() for the servers above; anything else is refused, so nothing can leave the tab through here. */
export async function tabFetch(url: string, { method = 'GET', headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Response> {
  const u = new URL(url);
  const handler = servers.get(u.origin);
  if (!handler) throw new Error('no such server in this tab: ' + u.origin);
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  let out: Answer;
  try {
    out = await handler({ method, path: u.pathname, query: u.searchParams, headers: lower, body: body ? JSON.parse(body) : null });
  } catch (e: any) {
    out = { status: 500, body: { error: String((e && e.message) || e) } };
  }
  const answer = jsonSafe(out.body ?? {});
  await watcher?.(u.pathname, out.status || 200, answer);
  return new Response(JSON.stringify(answer), { status: out.status || 200, headers: { 'content-type': 'application/json', ...(out.headers || {}) } });
}

export async function postJson(url: string, body: any, headers: Record<string, string> = {}) {
  const r = await tabFetch(url, { method: 'POST', headers, body: JSON.stringify(jsonSafe(body)) });
  return { status: r.status, body: await r.json() };
}
