// Connects to Tufy on this computer and carries out its requests in the user's tabs.
let ws, live = false, opening = false, timer; const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const badge = (on) => { chrome.action.setBadgeText({ text: on ? 'on' : '' }); chrome.action.setBadgeBackgroundColor({ color: '#2f7d4f' }); };

async function connect() {
  // Several events ask for a connection at startup; only one may be opened.
  if (opening || (ws && ws.readyState <= 1)) return; opening = true; let c; try { c = await (await fetch(chrome.runtime.getURL('config.json'))).json(); } catch { return; } finally { opening = false; }
  // After an Tufy update the files on disk are newer than what Chrome has loaded.
  if (c.version && c.version !== chrome.runtime.getManifest().version) return chrome.runtime.reload();
  const s = new WebSocket(`ws://127.0.0.1:${c.port}`); ws = s; live = false;
  s.onmessage = async (e) => {
    const m = JSON.parse(e.data);
    // Tufy proves itself first, so nothing else listening on this port can drive the browser.
    if (m.type === 'hello') { if (m.proof !== c.proof) return s.close(); live = true; badge(true); return s.send(JSON.stringify({ type: 'auth', token: c.token })); }
    if (!live || !m.op) return; let r; try { if (!OPS[m.op]) throw new Error(`Unknown request ${m.op}`); r = { id: m.id, ok: (await OPS[m.op](m.args ?? {})) ?? null }; } catch (x) { r = { id: m.id, error: String(x?.message ?? x) }; }
    if (s.readyState === 1) s.send(JSON.stringify(r));
  };
  s.onclose = () => { if (ws !== s) return; live = false; badge(false); clearTimeout(timer); timer = setTimeout(connect, 2000); };
}
// Regular traffic keeps this worker awake while connected; the alarm wakes it when it is not.
setInterval(() => { if (live && ws.readyState === 1) ws.send('{"type":"ping"}'); }, 20000);
chrome.alarms.create('connect', { periodInMinutes: 0.5 }); chrome.alarms.onAlarm.addListener(connect); chrome.runtime.onStartup.addListener(connect); chrome.runtime.onInstalled.addListener(connect); chrome.action.onClicked.addListener(connect); connect();

const info = (t) => ({ tab: t.id, title: t.title, url: t.url, active: t.active });
async function pick(id) {
  if (id !== undefined) return chrome.tabs.get(id).catch(() => { throw new Error('That tab is closed'); });
  const w = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }); const [t] = await chrome.tabs.query({ active: true, windowId: w.id }); if (!t) throw new Error('No open tab'); return t;
}
async function settled(id, ms = 12000) { const end = Date.now() + ms; await wait(150); while (Date.now() < end) { const t = await chrome.tabs.get(id); if (t.status === 'complete' && t.url && !t.pendingUrl) return t; await wait(100); } return chrome.tabs.get(id); }
async function show(t) { await chrome.tabs.update(t.id, { active: true }); await chrome.windows.update(t.windowId, { focused: true }); }
async function group(t) { try { const g = (await chrome.tabGroups.query({ title: 'Tufy', windowId: t.windowId }))[0]; const id = await chrome.tabs.group({ tabIds: t.id, ...(g ? { groupId: g.id } : { createProperties: { windowId: t.windowId } }) }); if (!g) await chrome.tabGroups.update(id, { title: 'Tufy', color: 'orange' }); } catch { /* grouping is only a visual aid */ } }
let last = null; // where the pointer was, so it carries on from there on the next page
async function page(t, op, args = {}) {
  if (!/^https?:/.test(t.url ?? '')) throw new Error(`Chrome does not let extensions work on this page: ${t.url || 'empty tab'}`);
  await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['page.js'] });
  const [r] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: async (op, args, from) => { const o = globalThis.__tufy; o.resume?.(from); try { return { ok: await o[op](args), at: o.where?.() }; } catch (e) { return { error: String(e?.message ?? e) }; } }, args: [op, args, last] });
  last = r?.result?.at ?? last;
  if (r?.result?.error) throw new Error(r.result.error); return r?.result?.ok;
}
const view = async (t, max) => { t = await settled(t.id); return { ...info(t), text: await page(t, 'read', { max }).catch((e) => `(${e.message})`) }; };

const OPS = {
  tabs: async () => (await chrome.tabs.query({ windowType: 'normal' })).map(info),
  tab: async ({ tab }) => info(await pick(tab)),
  open: async ({ url, tab }) => {
    let t; if (tab !== undefined) t = await chrome.tabs.update((await pick(tab)).id, { url, active: true }); else { t = await chrome.tabs.create({ url, active: true }).catch(() => undefined); t ??= (await chrome.windows.create({ url })).tabs[0]; await group(t); }
    await show(t); return view(t, 9000);
  },
  read: async ({ tab, find }) => { const t = await settled((await pick(tab)).id); return { ...info(t), text: await page(t, 'read', { max: 20000, find }) }; },
  describe: async ({ tab, ref }) => { const t = await pick(tab); return { ...info(t), ...(await page(t, 'describe', { ref })) }; },
  click: async ({ tab, ref }) => {
    const t = await pick(tab); await show(t); const before = new Set((await chrome.tabs.query({})).map((x) => x.id)); const r = await page(t, 'click', { ref });
    if (r?.open) { const n = await chrome.tabs.create({ url: r.open, active: true, openerTabId: t.id }); await group(n); return view(n, 9000); }
    await wait(350); const opened = (await chrome.tabs.query({ active: true, windowId: t.windowId })).find((x) => !before.has(x.id)); return view(opened ?? t, 9000);
  },
  type: async ({ tab, ref, text, submit }) => { const t = await pick(tab); await show(t); const v = await page(t, 'type', { ref, text, submit }); if (!submit) return { ...info(t), text: `The field now contains: ${v}` }; await wait(350); return view(t, 9000); },
  scroll: async ({ tab, pages }) => { const t = await pick(tab); await show(t); await page(t, 'scroll', { pages }); return view(t, 9000); },
  back: async ({ tab }) => { const t = await pick(tab); await chrome.tabs.goBack(t.id); return view(t, 9000); },
  select: async ({ tab }) => { const t = await pick(tab); await show(t); return info(t); },
  close: async ({ tab }) => { await chrome.tabs.remove((await pick(tab)).id); return null; },
  screenshot: async ({ tab }) => { const t = await pick(tab); await show(t); await wait(150); return { ...info(t), data: (await chrome.tabs.captureVisibleTab(t.windowId, { format: 'jpeg', quality: 70 })).split(',')[1] }; },
  idle: async () => { for (const t of await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'], active: true })) chrome.scripting.executeScript({ target: { tabId: t.id }, func: () => globalThis.__tufy?.leave() }).catch(() => {}); return null; },
};
