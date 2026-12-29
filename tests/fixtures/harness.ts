import { mkdtempSync, realpathSync } from 'node:fs'; import { tmpdir } from 'node:os'; import path from 'node:path'; import WebSocket from 'ws';
import { type RunningServer, startServer } from '../../packages/core/src/index.ts'; import type { CoreOptions } from '../../packages/core/src/core.ts'; import type { Api, CoreEvent, Method, Task } from '../../packages/shared/src/index.ts';
export const FIX = import.meta.dirname;
/** A temporary folder inside the one that tests/fixtures/setup.ts removes after the run. */
export const tmp = (n = 'test') => realpathSync(mkdtempSync(path.join(process.env.TUFY_TEST_TMP ?? tmpdir(), `${n}-`)));
export const KEY = Buffer.alloc(32, 7);
export async function boot(o: Partial<CoreOptions> = {}): Promise<Harness> { const dataDir = o.dataDir ?? tmp('data'); const s = await startServer({ masterKey: KEY, retryDelayMs: () => 20, headless: true, ...o, dataDir }); s.core.setSettings({ approvals: 'ask' }); return Harness.open(s, dataDir); }
export class Harness {
  events: CoreEvent[] = []; #ws: WebSocket; #n = 0; #p = new Map<number, [(v: any) => void, (e: Error) => void]>(); server: RunningServer; dataDir: string;
  constructor(ws: WebSocket, server: RunningServer, dataDir: string) { this.#ws = ws; this.server = server; this.dataDir = dataDir; ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.type === 'event') this.events.push(m.event); else if (m.id) { const [ok, no] = this.#p.get(m.id)!; if (m.type === 'result') ok(m.result); else no(Object.assign(new Error(m.message), { code: m.code })); } }); }
  static async open(server: RunningServer, dataDir: string) { const ws = new WebSocket(`ws://127.0.0.1:${server.port}`); await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); }); ws.send(JSON.stringify({ type: 'auth', token: server.token })); await new Promise((r) => ws.once('message', r)); return new Harness(ws, server, dataDir); }
  call<M extends Method>(method: M, params: Api[M]['params'] = {} as never): Promise<Api[M]['result']> { const id = ++this.#n; return new Promise((a, b) => { this.#p.set(id, [a, b]); this.#ws.send(JSON.stringify({ type: 'call', id, method, params })); }); }
  async until<T>(f: () => T | undefined | false | Promise<T | undefined | false>, ms = 10_000): Promise<T> { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error('condition not met in time'); await new Promise((r) => setTimeout(r, 15)); } }
  task(id: string, ...status: Task['status'][]) { return this.until(async () => (await this.call('tasks.list')).find((t) => t.id === id && status.includes(t.status))); }
  approval() { return this.until(async () => (await this.call('approvals.list'))[0]); }
  async agent(cwd: string, name = 'Fake', extra: object = {}) { const a = await this.call('agents.save', { name, kind: 'acp', cwd, command: process.execPath, args: [path.join(FIX, 'fake-acp.mjs')], exposeTools: true, ...extra }); await this.call('agents.connect', { id: a.config.id }); return a.config.id; }
  async close() { this.#ws.close(); await this.server.close(); }
}
