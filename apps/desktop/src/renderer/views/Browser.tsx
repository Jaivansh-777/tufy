import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import type { BrowserSessionInfo } from '@tufy/shared';
import { act, call, useStore } from '../store.ts';
import { Button, Empty, Go, Icon, pause } from '../ui.tsx';

export function Browser() {
  const v = useStore((s) => s.browserVersion); const agents = useStore((s) => s.agents); const [list, setList] = useState<BrowserSessionInfo[]>([]); const [pick, setPick] = useState<string>(); useEffect(() => { void call('browser.sessions').then(setList).catch(() => {}); }, [v]); const s = list.find((x) => x.id === pick) ?? list[0]; const open = async (headless: boolean) => { const n = await act(call('browser.open', { headless })); if (n) setPick(n.id); };
  return <div className="split"><nav className="list" aria-label="Browser sessions"><header><h1>Browser</h1><Icon label="New session" onClick={() => open(true)}><Plus size={16} /></Icon></header>{list.map((x) => <button type="button" key={x.id} aria-current={x === s} onClick={() => setPick(x.id)}><b>{x.owner === 'user' ? 'Yours' : agents.find((a) => a.config.id === x.owner)?.config.name ?? 'Agent'}</b><span className="dim clip">{x.tabs.find((t) => t.active)?.title || 'Empty page'}</span></button>)}</nav>
    {s ? <Session key={s.id} s={s} /> : <div className="page"><YourChrome /><Empty title="No browser sessions" action={<div className="actions"><Button kind="primary" onClick={() => open(true)}>Start a session</Button><Button onClick={() => open(false)}>Start in a window</Button></div>}>Agents open their own Chrome window when they need one, and it appears here too. Sessions you start are separate and begin empty.</Empty></div>}</div>;
}
function YourChrome() {
  const c = useStore((s) => s.chrome); if (!c) return null; if (c.connected) return <section className="control"><div><h2>Your Chrome is connected</h2><p>Agents can work in your tabs. You see an orange frame and pointer while they do.</p></div></section>;
  return <section className="control"><div><h2>Let agents work in your own Chrome</h2>{c.problem ? <p className="bad">{c.problem}</p> : <ol><li>Open <code>chrome://extensions</code> in Chrome.</li><li>Turn on Developer mode, at the top right.</li><li>Choose Load unpacked and pick this folder:<br /><code>{c.folder}</code></li></ol>}</div>{!c.problem && <Go run={() => act(navigator.clipboard.writeText(c.folder), 'Folder copied')}>Copy folder</Go>}</section>;
}
function Session({ s }: { s: BrowserSessionInfo }) {
  const tab = s.tabs.find((t) => t.active); const [url, setUrl] = useState(''); const [img, setImg] = useState<string>(); useEffect(() => { setUrl(tab?.url === 'about:blank' ? '' : tab?.url ?? ''); }, [tab?.url]);
  useEffect(() => { let on = true; const loop = async () => { while (on) { try { const r = await call('browser.screenshot', { sessionId: s.id }); if (on) setImg(`data:${r.mimeType};base64,${r.data}`); } catch { /* page is busy */ } await pause(1500); } }; void loop(); return () => { on = false; }; }, [s.id]);
  return <main className="work"><form className="bar" onSubmit={(e) => { e.preventDefault(); if (url.trim()) void act(call('browser.navigate', { sessionId: s.id, url: url.trim() })); }}><input className="mono grow" aria-label="Address" placeholder="Enter an address" value={url} onChange={(e) => setUrl(e.target.value)} /><Button type="submit" kind="primary">Open</Button><Go run={() => act(call('browser.close', { id: s.id }))}>End session</Go></form>
    <div className="shot">{img ? <img src={img} alt={`Live view of ${tab?.title || 'the page'}`} /> : <p className="dim">Loading the view</p>}</div><p className="dim pad">{s.tabs.length} {s.tabs.length === 1 ? 'tab' : 'tabs'}, {s.headless ? 'no window' : 'in its own window'}. {s.downloads.length > 0 && `Downloads: ${s.downloads.map((d) => d.path).join(', ')}`}</p></main>;
}
