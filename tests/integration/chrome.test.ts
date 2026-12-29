import { createServer } from 'node:http'; import type { AddressInfo } from 'node:net'; import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'; import path from 'node:path'; import { type BrowserContext, chromium } from 'playwright'; import WebSocket from 'ws'; import { afterAll, beforeAll, expect, it } from 'vitest'; import { boot, type Harness, tmp } from '../fixtures/harness.ts';
let h: Harness, ctx: BrowserContext, base = ''; const agent = { type: 'agent', id: 'ag', name: 'Ag' } as const; const call = async (id: string, input: object = {}) => (await h.server.core.registry.call(id, input as never, { actor: agent, workspace: '/tmp' })).content.map((c: any) => c.text ?? c.mimeType).join('');
const PAGE = `<title>Shop</title><h1>Jobs</h1><p>Two openings</p><form action="/find"><label>Search <input name="q"></label></form><input type="password" aria-label="Secret" value="hunter2"><a href="/next" target="_blank">Details</a><button onclick="document.title='Clicked';this.innerText='Done'">Apply</button><button onclick="document.title='PAID'">Pay now</button><select aria-label="City"><option>Delhi<option>Sirsa</select><div contenteditable aria-label="Note"></div><p style="display:none">invisible trap</p>`;
const srv = createServer((q, r) => r.setHeader('content-type', 'text/html').end(q.url === '/' ? PAGE : `<title>At ${q.url}</title><p>Arrived ${q.url}</p>`));
const ref = (text: string, name: string) => new RegExp(`\\[(r\\d+)\\] \\w+ "${name}`).exec(text)![1]!;
beforeAll(async () => {
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`; h = await boot(); h.server.core.setSettings({ approvals: 'auto' }); const ext = path.join(h.dataDir, 'chrome-extension');
  const profile = tmp('chrome');
  // As in a browser where someone has loaded an unpacked extension. Without it Chrome turns such extensions off when they reload.
  mkdirSync(path.join(profile, 'Default')); writeFileSync(path.join(profile, 'Default/Preferences'), JSON.stringify({ extensions: { ui: { developer_mode: true } } })); ctx = await chromium.launchPersistentContext(profile, { ...(process.env.TUFY_TEST_CHROMIUM ? { executablePath: process.env.TUFY_TEST_CHROMIUM } : { channel: 'chromium' }), headless: true, chromiumSandbox: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] }); await h.until(async () => (await h.call('chrome.status')).connected, 15_000);
}); afterAll(async () => { await ctx?.close(); await h?.close(); srv.closeAllConnections(); srv.close(); });

it('reads, types, clicks and follows new tabs in the real browser', async () => {
  const t = await call('chrome_open', { url: `${base}/` }); expect(t).toContain('# Jobs'); expect(t).toContain('Two openings'); expect(t).not.toContain('invisible trap'); expect(t).not.toContain('hunter2');
  expect(await call('chrome_type', { ref: ref(t, 'City'), text: 'sirsa' })).toContain('Sirsa'); expect(await call('chrome_type', { ref: ref(t, 'Note'), text: 'hello there' })).toContain('hello there'); await expect(call('chrome_type', { ref: ref(t, 'Secret'), text: 'x' })).rejects.toThrow('passwords');
  expect(await call('chrome_click', { ref: ref(t, 'Apply') })).toMatch(/Clicked[\s\S]*button "Done"/); expect(await call('chrome_click', { ref: ref(t, 'Details') })).toContain('Arrived /next'); expect(await call('chrome_tabs', { action: 'list' })).toContain('At /next');
});
it('shows a pointer that stays visible, moves to its target and carries on to the next page', async () => {
  const pointer = () => ctx.serviceWorkers()[0]!.evaluate(async () => { const c = (globalThis as any).chrome; const [t] = await c.tabs.query({ active: true, lastFocusedWindow: true }); return (await c.scripting.executeScript({ target: { tabId: t.id }, func: () => (globalThis as any).__tufy.shown() }))[0].result as { opacity: number; x: number; y: number }; });
  const t = await call('chrome_open', { url: `${base}/` }); await h.until(async () => (await pointer()).opacity === 1); const a = await pointer(); await call('chrome_click', { ref: ref(t, 'Apply') }); const b = await pointer(); expect(b.opacity).toBe(1); expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(20);
  await call('chrome_open', { url: `${base}/next` }); const c = await pointer(); expect(Math.hypot(b.x - c.x, b.y - c.y)).toBeLessThan(5);
});
it('submits a search, and asks before paying even in automatic mode', async () => {
  const t = await call('chrome_open', { url: `${base}/` }); const pay = call('chrome_click', { ref: ref(t, 'Pay now') }); pay.catch(() => {}); const a = await h.approval(); expect(a.request.summary).toContain('Pay now'); await h.call('approvals.answer', { id: a.id, answer: 'deny' }); await expect(pay).rejects.toThrow('Denied');
  expect(await call('chrome_type', { ref: ref(t, 'Search'), text: 'dev jobs', submit: true })).toContain('Arrived /find?q=dev+jobs'); await expect(call('chrome_open', { url: 'file:///etc/passwd' })).rejects.toThrow('Only http'); expect(await call('chrome_screenshot')).toBe('image/jpeg');
  await h.call('settings.set', { blockedHosts: ['127.0.0.1'] }); await expect(call('chrome_read')).rejects.toThrow('blocks this site'); await h.call('settings.set', { blockedHosts: [] });
});
it('accepts only the extension', async () => {
  const { port } = h.server.core.store.get<{ port: number }>('settings', 'chrome')!; const code = (origin: string) => new Promise((r) => { const w = new WebSocket(`ws://127.0.0.1:${port}`, { origin }); w.on('message', () => w.send('{"type":"auth","token":"wrong"}')); w.on('close', () => r('closed')); w.on('error', () => r('refused')); });
  expect(await code('https://evil.test')).toBe('refused'); expect(await code('chrome-extension://nmdmaodoldijchlebbdpdnmickheodjc')).toBe('closed'); expect((await h.call('chrome.status')).connected).toBe(true);
});
it('fails a request at once when its connection is replaced', async () => {
  const x = await boot(); try {
    const { port, token } = x.server.core.store.get<{ port: number; token: string }>('settings', 'chrome')!; const join = () => new Promise<WebSocket>((r) => { const w = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'chrome-extension://nmdmaodoldijchlebbdpdnmickheodjc' }); w.once('message', () => { w.send(JSON.stringify({ type: 'auth', token })); r(w); }); });
    await join(); await x.until(async () => (await x.call('chrome.status')).connected); const lost = x.server.core.chrome.call('tabs'); lost.catch(() => {}); const second = await join(); await expect(lost).rejects.toThrow('was lost'); expect((await x.call('chrome.status')).connected).toBe(true); second.close();
  } finally { await x.close(); }
});
it('reloads itself when Tufy has written newer files', async () => {
  const file = (n: string) => path.join(h.dataDir, 'chrome-extension', n); for (const n of ['manifest.json', 'config.json']) writeFileSync(file(n), JSON.stringify({ ...JSON.parse(readFileSync(file(n), 'utf8')), version: '0.1.0.7' }));
  h.server.core.chrome.drop(); await h.until(async () => (await h.call('chrome.status')).connected && ctx.serviceWorkers().length > 0 && (await ctx.serviceWorkers().at(-1)!.evaluate(() => (globalThis as any).chrome.runtime.getManifest().version).catch(() => '')) === '0.1.0.7', 15_000);
}, 30_000);
it('leaves the separate browser out of the tool list while Chrome is connected', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js'); const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js'); const { mcpEndpoint } = await import('../../packages/core/src/mcp-endpoint.ts');
  const core = h.server.core; let on = true; const live = { config: { id: 'ag', name: 'Ag' }, task: { id: 't', cwd: '/tmp', access: 'write' } }; const s = createServer(mcpEndpoint({ agents: { byToken: () => live } as never, registry: core.registry, signal: () => new AbortController().signal, redactor: core.redactor, chrome: () => on })); await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const c = new Client({ name: 't', version: '1' }); await c.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(s.address() as AddressInfo).port}/`), { requestInit: { headers: { authorization: 'Bearer x' } } }) as never);
  try {
    const names = async () => (await c.listTools()).tools.map((t) => t.name); expect((await names()).some((n) => n.startsWith('browser_'))).toBe(false); expect(await names()).toContain('chrome_open'); expect(JSON.stringify(await c.callTool({ name: 'browser_navigate', arguments: { url: base } }))).toContain('Use chrome_open'); const shop = JSON.stringify(await c.callTool({ name: 'chrome_open', arguments: { url: `${base}/` } })); const id = /\[(r\d+)\] \w+ \\"Apply/.exec(shop)![1]!; expect(JSON.stringify(await c.callTool({ name: 'chrome_click', arguments: { id, element: 'Apply button' } }))).toContain('Done'); on = false; expect(await names()).toContain('browser_navigate');
  } finally { await c.close(); s.closeAllConnections(); s.close(); }
});
