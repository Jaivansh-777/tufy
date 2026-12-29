import { createServer } from 'node:http'; import type { AddressInfo } from 'node:net'; import { expect, it } from 'vitest'; import { BrowserManager, browserTools } from '../../packages/browser-control/src/index.ts'; import { tmp } from '../fixtures/harness.ts';
it("shows the same pointer in Tufy's own browser, out of the page's reach", async () => {
  const srv = createServer((q, r) => r.setHeader('content-type', 'text/html').end(`<title>${q.url}</title><button style="margin:300px" onclick="document.title='hit '+typeof __tufy">Go</button>`)); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const m = new BrowserManager({ downloadsDir: tmp(), profilesDir: tmp(), agentsHeadless: true, pointer: true, network: () => 'allow' }); const c = { actor: { type: 'agent', id: 'a', name: 'A' }, signal: AbortSignal.timeout(20_000) } as never; const run = async (id: string, i: object) => ((await browserTools(m).find((t) => t.id === id)!.execute(i as never, c)).content[0] as { text: string }).text;
  try {
    const t = await run('browser_navigate', { url: base }); const id = await m.sessionFor('a', 'A'); await run('browser_click', { ref: /button "Go" \[ref=(\w+)\]/.exec(t)![1] }); expect(await m.page(id).title()).toBe('hit undefined'); const a = (await m.pointerState(id))!; const b = (await m.page(id).locator('button').boundingBox())!;
    expect(a.opacity).toBeGreaterThan(0); expect(Math.abs(a.x - b.x - b.width / 2)).toBeLessThan(3); await run('browser_navigate', { url: `${base}/two` }); const n = (await m.pointerState(id))!; expect(Math.hypot(n.x - a.x, n.y - a.y)).toBeLessThan(5);
  } finally { await m.closeAll(); srv.closeAllConnections(); srv.close(); }
});
it('does not wait for hidden elements, and follows a visible link to the same address', async () => {
  const srv = createServer((q, r) => r.setHeader('content-type', 'text/html').end(q.url === '/' ? '<title>Home</title><style>.x{visibility:hidden}</style><div class="x"><a id="a" href="/go">Go</a><button id="b">No</button></div><a href="/go">Go</a>' : `<title>${q.url}</title>`)); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`;
  const m = new BrowserManager({ downloadsDir: tmp(), profilesDir: tmp(), agentsHeadless: true, network: () => 'allow' }); const c = { actor: { type: 'agent', id: 'a', name: 'A' }, signal: AbortSignal.timeout(20_000) } as never; const run = async (id: string, i: object) => ((await browserTools(m).find((t) => t.id === id)!.execute(i as never, c)).content[0] as { text: string }).text;
  try {
    await run('browser_navigate', { url: base }); const t0 = Date.now(); await expect(run('browser_click', { selector: '#b' })).rejects.toThrow(/hidden/); expect(Date.now() - t0).toBeLessThan(4000); expect(await run('browser_click', { selector: '#a', element: 'Go link' })).toContain('/go');
  } finally { await m.closeAll(); srv.closeAllConnections(); srv.close(); }
});
