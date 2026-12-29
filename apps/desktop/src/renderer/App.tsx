import { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Globe, House, Monitor, OctagonX, Settings2, SquareTerminal, Waypoints, Wrench, X } from 'lucide-react';
import { Approvals } from './Approvals.tsx';
import { act, call, dismiss, useStore } from './store.ts';
import { Boundary, Button, Empty, Go as GoButton, Icon } from './ui.tsx';
import { Agents } from './views/Agents.tsx';
import { Browser } from './views/Browser.tsx';
import { Computer } from './views/Computer.tsx';
import { Overview } from './views/Overview.tsx';
import { Settings } from './views/Settings.tsx';
import { Tasks } from './views/Tasks.tsx';
import { Terminals } from './views/Terminals.tsx';
import { Tools } from './views/Tools.tsx';

const NAV = [['overview', 'Overview', House], ['agents', 'Agents', Bot], ['tasks', 'Orchestration', Waypoints], ['terminals', 'Terminals', SquareTerminal], ['browser', 'Browser', Globe], ['computer', 'Computer', Monitor], ['tools', 'Tools', Wrench], ['settings', 'Settings', Settings2]] as const;
export type View = (typeof NAV)[number][0]; export type Go = (v: View, focus?: string) => void;

export function App() {
  const [at, setAt] = useState<{ v: View; focus?: string; n: number }>({ v: 'overview', n: 0 }); const go: Go = (v, focus) => setAt((x) => ({ v, focus, n: x.n + 1 })); const [palette, setPalette] = useState(false); const link = useStore((s) => s.link); const linkError = useStore((s) => s.linkError); const stopped = useStore((s) => s.health?.stopped); const control = useStore((s) => s.computer?.control); const running = useStore((s) => s.tasks.filter((t) => t.status === 'running').length); const toasts = useStore((s) => s.toasts);
  useEffect(() => { const key = (e: KeyboardEvent) => { if (!e.ctrlKey && !e.metaKey) return; if (e.shiftKey && e.code === 'Period') { e.preventDefault(); void act(call('system.stop')); } else if (!e.shiftKey && e.key.toLowerCase() === 'k' && !(e.target as Element).closest?.('.screen')) { e.preventDefault(); setPalette((p) => !p); } else if (!e.shiftKey && !e.altKey && /^[1-8]$/.test(e.key)) { e.preventDefault(); go(NAV[+e.key - 1]![0]); } }; window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true); }, []);
  if (link !== 'connected') return <div className="boot"><Empty title={link === 'failed' ? 'Tufy could not start' : link === 'lost' ? 'Reconnecting to the core' : 'Starting'}>{link === 'failed' ? linkError : link === 'lost' ? 'Your saved work is safe. Tasks that were running will be marked as interrupted.' : undefined}</Empty></div>;
  const view = { overview: <Overview go={go} />, agents: <Agents focus={at.focus} go={go} />, tasks: <Tasks focus={at.focus} />, terminals: <Terminals focus={at.focus} />, browser: <Browser />, computer: <Computer />, tools: <Tools />, settings: <Settings /> }[at.v];
  return <div className="app"><nav className="side" aria-label="Main"><div className="brand">Tufy</div>{NAV.map(([v, label, I], i) => <button type="button" key={v} aria-current={at.v === v ? 'page' : undefined} title={`${label} (Ctrl+${i + 1})`} onClick={() => go(v)}><I size={16} strokeWidth={1.75} /><span>{label}</span>{v === 'tasks' && running > 0 && <em>{running}</em>}</button>)}<div className="grow" /><button type="button" className="hint" onClick={() => setPalette(true)}><span>Jump to</span><kbd>Ctrl K</kbd></button>{stopped ? <GoButton className="stop released" run={() => act(call('system.release'), 'Agents can be connected again')}>Release stop</GoButton> : <GoButton kind="danger" className="stop" title="Stop all agent activity (Ctrl+Shift+.)" run={() => act(call('system.stop'))}><OctagonX size={16} /><span>Stop everything</span></GoButton>}</nav>
    <div className="main">{stopped && <p className="banner stopped">Emergency stop is on. Agents are disconnected and every request is denied. Your own terminals are still open.</p>}{control === 'agents' && !stopped && running > 0 && <p className="banner">Agents may use your mouse and keyboard. <Button small onClick={() => act(call('computer.control', { control: 'human' }))}>Take over</Button></p>}<Boundary key={at.v} name={NAV.find((x) => x[0] === at.v)![1]}><div className="view">{view}</div></Boundary></div><Approvals />
    <div className="toasts" role="status">{toasts.map((t) => <p key={t.id} className={t.tone}><span>{t.text}</span><Icon label="Dismiss" onClick={() => dismiss(t.id)}><X size={14} /></Icon></p>)}</div>{palette && <Palette go={go} onClose={() => setPalette(false)} />}</div>;
}
function Palette({ go, onClose }: { go: Go; onClose(): void }) {
  const { agents, tasks } = useStore((s) => s); const [q, setQ] = useState(''); const [i, setI] = useState(0); const ref = useRef<HTMLDialogElement>(null); useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  const items = useMemo(() => [...NAV.map(([v, l]) => ({ k: v as string, l: l as string, d: 'View', f: () => go(v) })), ...agents.map((a) => ({ k: a.config.id, l: a.config.name, d: 'Agent', f: () => go('agents', a.config.id) })), ...tasks.slice(0, 50).map((t) => ({ k: t.id, l: t.title, d: 'Task', f: () => go('tasks', t.id) }))].filter((x) => x.l.toLowerCase().includes(q.toLowerCase())).slice(0, 10), [q, agents, tasks]); const run = (n: number) => { items[n]?.f(); onClose(); };
  return <dialog ref={ref} className="palette" aria-label="Jump to" onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}><input autoFocus placeholder="Jump to a view, agent or task" aria-label="Search" value={q} onChange={(e) => { setQ(e.target.value); setI(0); }} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(i + 1, items.length - 1)); } if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(i - 1, 0)); } if (e.key === 'Enter') run(i); }} /><ul>{items.map((x, n) => <li key={x.k}><button type="button" tabIndex={-1} data-on={n === i} onMouseEnter={() => setI(n)} onClick={() => run(n)}><span className="clip">{x.l}</span><small>{x.d}</small></button></li>)}{!items.length && <li className="dim pad">Nothing matches.</li>}</ul></dialog>;
}
