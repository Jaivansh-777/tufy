import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';
import { type ClientMessage, type TufyError, type ServerMessage, errorMessage } from '@tufy/shared';
import { Core, type CoreOptions } from './core.ts';
import { mcpEndpoint } from './mcp-endpoint.ts';
import { methods } from './methods.ts';

/** Two cores on one data folder would run every task twice. */
function lock(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 }); const file = path.join(dir, 'core.lock');
  if (existsSync(file)) { const pid = Number(readFileSync(file, 'utf8')); let alive = false; try { process.kill(pid, 0); alive = pid > 0 && pid !== process.pid; } catch { /* stale */ } if (alive) throw new Error(`Tufy is already running on this data folder (process ${pid})`); }
  writeFileSync(file, String(process.pid)); return () => rmSync(file, { force: true });
}
export interface RunningServer { core: Core; port: number; token: string; close(): Promise<void> }
const message = z.discriminatedUnion('type', [z.object({ type: z.literal('auth'), token: z.string() }), z.object({ type: z.literal('call'), id: z.number(), method: z.string(), params: z.unknown() })]);
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** Loopback only. Clients authenticate with a token in their first message; the Host check stops DNS rebinding from web pages. */
export async function startServer(o: CoreOptions & { port?: number }): Promise<RunningServer> {
  const unlock = lock(o.dataDir); const core = new Core(o); const token = randomBytes(32).toString('base64url'); core.redactor.add(token); let port = 0;
  const localHost = (h?: string) => h === `127.0.0.1:${port}` || h === `localhost:${port}`; const clients = new Set<WebSocket>();
  const mcp = mcpEndpoint({ agents: core.agents, registry: core.registry, signal: (id) => core.orchestrator.signal(id), redactor: core.redactor, chrome: () => core.chrome.connected });
  const http = createServer((req, res) => {
    if (!localHost(req.headers.host) || req.headers.origin) return void res.writeHead(403).end();
    if (req.url === '/mcp') return void mcp(req, res).catch((e) => { core.log.error('mcp request failed', { error: errorMessage(e) }); if (!res.headersSent) res.writeHead(500); res.end(); });
    if (req.url === '/health') return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    res.writeHead(404).end();
  });
  http.requestTimeout = 0; // Tool calls can wait on a human.
  const wss = new WebSocketServer({ server: http, maxPayload: 16_000_000, verifyClient: ({ req }: { req: { headers: { host?: string } } }) => localHost(req.headers.host) });
  const send = (ws: WebSocket, m: ServerMessage) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
  wss.on('connection', (ws) => {
    let authed = false; const timer = setTimeout(() => { if (!authed) ws.close(4001, 'auth timeout'); }, 5000);
    ws.on('error', () => {}); ws.on('close', () => { clearTimeout(timer); clients.delete(ws); });
    ws.on('message', async (raw) => {
      let m: ClientMessage; try { m = message.parse(JSON.parse(String(raw))) as ClientMessage; } catch { return ws.close(4002, 'bad message'); }
      if (m.type === 'auth') { if (!same(m.token, token)) return ws.close(4003, 'bad token'); authed = true; clearTimeout(timer); clients.add(ws); return send(ws, { type: 'ready' }); }
      if (!authed) return ws.close(4001, 'not authenticated');
      try {
        const def = Object.hasOwn(methods, m.method) ? methods[m.method] : undefined; if (!def) throw new Error(`Unknown method ${m.method}`); const p = def.schema.safeParse(m.params ?? {});
        if (!p.success) throw Object.assign(new Error(p.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')), { code: 'bad_input' });
        send(ws, { type: 'result', id: m.id, result: (await (def.run as (p: unknown, c: Core) => unknown)(p.data, core)) ?? null });
      } catch (e) { send(ws, { type: 'error', id: m.id, message: core.redactor.text(errorMessage(e)), code: (e as TufyError).code ?? 'internal' }); }
    });
  });
  core.events.on((event) => { if (!clients.size) return; const s = JSON.stringify({ type: 'event', event } satisfies ServerMessage); for (const c of clients) if (c.readyState === c.OPEN) { if (c.bufferedAmount > 64_000_000) c.terminate(); else c.send(s); } });
  await new Promise<void>((resolve, reject) => { http.once('error', reject); http.listen(o.port ?? 0, '127.0.0.1', resolve); });
  port = (http.address() as AddressInfo).port; core.mcpUrl = `http://127.0.0.1:${port}/mcp`; await core.start();
  return { core, port, token, close: async () => { await core.close(); for (const c of wss.clients) c.terminate(); wss.close(); http.closeAllConnections(); await new Promise<void>((r) => http.close(() => r())); unlock(); } };
}
