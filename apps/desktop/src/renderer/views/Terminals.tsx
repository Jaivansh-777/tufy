import { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { Plus, X } from 'lucide-react';
import type { TerminalInfo } from '@tufy/shared';
import { act, call, termData, useStore } from '../store.ts';
import { Button, Empty, Go, Icon, Status, short } from '../ui.tsx';

export function Terminals({ focus }: { focus?: string }) {
  const list = useStore((s) => s.terminals); const [pick, setPick] = useState(focus); useEffect(() => { if (focus) setPick(focus); }, [focus]); const t = list.find((x) => x.id === pick) ?? list.at(-1); const open = async (o = {}) => { const n = await act(call('terminals.create', o)); if (n) setPick(n.id); };
  return <div className="terms"><div className="tabs" role="tablist">{list.map((x) => <div key={x.id} className="tab" data-on={x === t}><button type="button" role="tab" aria-selected={x === t} onClick={() => setPick(x.id)}>{x.title}{x.owner !== 'user' ? ' (agent)' : ''}</button><Icon label={`Close ${x.title}`} onClick={() => act(call('terminals.close', { id: x.id }))}><X size={12} /></Icon></div>)}<Icon label="New terminal" onClick={() => open()}><Plus size={16} /></Icon></div>
    {t ? <><div className="term-bar"><span className="mono grow clip">{short(t.cwd)}</span><Status s={t.status} text={t.status === 'exited' ? `Exited with code ${t.exitCode ?? 'unknown'}` : t.status === 'restored' ? 'From your last session' : `Process ${t.pid}`} />{t.status === 'running' ? <Go small run={() => act(call('terminals.interrupt', { id: t.id }))}>Interrupt</Go> : <Button small onClick={() => open({ command: t.command, args: t.args, cwd: t.cwd, title: t.title })}>Run again</Button>}</div><Screen key={t.id} t={t} /></> : <Empty title="No terminals open" action={<Button kind="primary" onClick={() => open()}>New terminal</Button>}>Run shells and interactive agents side by side. They keep running while you work elsewhere.</Empty>}</div>;
}
function Screen({ t }: { t: TerminalInfo }) {
  const box = useRef<HTMLDivElement>(null); const status = useRef(t.status); status.current = t.status;
  useEffect(() => {
    const css = getComputedStyle(document.documentElement); const v = (n: string) => css.getPropertyValue(n).trim(); const term = new Terminal({ fontFamily: "'Geist Mono Variable', monospace", fontSize: 13, lineHeight: 1.25, cursorBlink: true, scrollback: 10_000, theme: { background: v('--term'), foreground: v('--term-text'), cursor: v('--term-text'), selectionBackground: '#6b7a9055' } }); const fit = new FitAddon(); term.loadAddon(fit); term.open(box.current!);
    let seen = -1; const queue: { data: string; offset: number }[] = []; const write = (e: { data: string; offset: number }) => { if (e.offset > seen) { term.write(e.data); seen = e.offset; } };
    // Live data can arrive before the snapshot, so it waits and is matched by offset.
    const on = (e: { id: string; data: string; offset: number }) => { if (e.id !== t.id) return; if (seen < 0) queue.push(e); else write(e); }; termData.add(on);
    void call('terminals.snapshot', { id: t.id }).then((s) => { term.write(s.data); seen = s.offset; queue.forEach(write); }).catch(() => {});
    const size = () => { try { fit.fit(); } catch { return; } if (status.current === 'running') void call('terminals.resize', { id: t.id, cols: term.cols, rows: term.rows }).catch(() => {}); }; const input = term.onData((data) => { if (status.current === 'running') void call('terminals.write', { id: t.id, data }).catch(() => {}); });
    const ro = new ResizeObserver(size); ro.observe(box.current!); size(); term.focus(); return () => { termData.delete(on); input.dispose(); ro.disconnect(); term.dispose(); };
  }, [t.id]);
  return <div className="screen" ref={box} data-testid="terminal" />;
}
