import { useEffect, useMemo, useRef } from 'react';
import type { AgentEvent, Task, TaskEventRecord } from '@tufy/shared';
import { loadEvents, useStore } from '../store.ts';

const NONE: TaskEventRecord[] = []; type Block = AgentEvent & { key: number };
/** Folds raw events into blocks. Everything is rendered as plain text because agent output is untrusted. */
function fold(records: TaskEventRecord[]): Block[] {
  const out: Block[] = []; const tools = new Map<string, number>();
  for (const { seq, event: e } of records) {
    const last = out.at(-1);
    if ((e.type === 'text' || e.type === 'thinking') && last?.type === e.type) out[out.length - 1] = { ...last, text: last.text + e.text } as Block;
    else if (e.type === 'tool' && tools.has(e.callId)) { const i = tools.get(e.callId)!; const old = out[i] as Extract<Block, { type: 'tool' }>; out[i] = { ...old, ...e, title: e.title || old.title, input: e.input ?? old.input, output: e.output ?? old.output }; }
    else { if (e.type === 'tool') tools.set(e.callId, out.length); out.push({ ...e, key: seq }); }
  }
  return out;
}
export function Transcript({ task, prompt = true }: { task: Task; prompt?: boolean }) {
  const records = useStore((s) => s.events[task.id]) ?? NONE; useEffect(() => { void loadEvents(task.id); }, [task.id]); const blocks = useMemo(() => fold(records), [records]);
  return <article className="turn">{prompt && <div className="ask"><pre>{task.prompt}</pre></div>}
    {blocks.map((b) => b.type === 'text' ? <pre className="say" key={b.key}>{b.text.trim()}</pre> : b.type === 'thinking' ? <details className="think" key={b.key}><summary>Reasoning</summary><pre>{b.text}</pre></details>
      : b.type === 'tool' ? <details className={`tool ${b.status}`} key={b.key}><summary><i /><code>{b.title || b.kind || 'Tool'}</code><span>{{ pending: 'waiting', running: 'running', done: '', failed: 'failed' }[b.status]}</span></summary>{b.input && <pre>{b.input}</pre>}{b.output && <pre>{b.output}</pre>}{!b.input && !b.output && <p className="dim">The agent sent no details.</p>}</details>
      : b.type === 'notice' ? <p className={`notice ${b.level}`} key={b.key}>{b.text}</p> : null)}
    {task.status === 'running' && <p className="working">Working</p>}{task.status === 'queued' && <p className="dim">{task.waitingOn ?? 'Waiting to start'}</p>}</article>;
}
/** Follows new output unless the user has scrolled up. */
export function Follow({ children, dep }: { children: React.ReactNode; dep: unknown }) {
  const ref = useRef<HTMLDivElement>(null); const stick = useRef(true); useEffect(() => { stick.current = true; }, [dep]); useEffect(() => { const e = ref.current; if (!e) return; const o = new MutationObserver(() => { if (stick.current) e.scrollTop = e.scrollHeight; }); o.observe(e, { childList: true, subtree: true, characterData: true }); e.scrollTop = e.scrollHeight; return () => o.disconnect(); }, []);
  return <div className="scroll" ref={ref} onScroll={(e) => { const t = e.currentTarget; stick.current = t.scrollHeight - t.scrollTop - t.clientHeight < 60; }}>{children}</div>;
}
