import { useState } from 'react';
import { useStore } from '../store.ts';
import { VoiceSetup, Welcome } from './Welcome.tsx';
import { Button, Empty, Head, Status, ago, short, span, useTick } from '../ui.tsx';
import type { Go } from '../App.tsx';

export function Overview({ go }: { go: Go }) {
  const { agents, tasks, sources, tools, health, terminals, providers } = useStore((s) => s); useTick(1000);
  const on = agents.filter((a) => a.state === 'idle' || a.state === 'busy'); const running = tasks.filter((t) => t.status === 'running'); const queued = tasks.filter((t) => t.status === 'queued'); const recent = tasks.filter((t) => t.endedAt).sort((a, b) => b.endedAt! - a.endedAt!).slice(0, 6); const name = (id: string) => agents.find((a) => a.config.id === id)?.config.name ?? 'Removed agent';
  const [busy, setBusy] = useState(false); const fresh = !agents.length || busy;
  return <div className="page"><Head title="Overview" sub={`${on.length} of ${agents.length} agents connected, ${running.length} ${running.length === 1 ? 'task' : 'tasks'} running, ${queued.length} waiting`}><Button kind="primary" onClick={() => go('agents', agents.length ? undefined : 'new')}>{agents.length ? 'New task' : 'Add an agent'}</Button></Head>
    {fresh ? <Welcome onBusy={setBusy} /> : <VoiceSetup />}
    <div className="two"><div>
      <section><h2>Agents</h2>{agents.length ? <ul className="rows">{agents.map((a) => <li key={a.config.id}><button type="button" onClick={() => go('agents', a.config.id)}><b>{a.config.name}</b><span className="dim grow">{a.currentTaskId ? tasks.find((t) => t.id === a.currentTaskId)?.title : a.error ?? short(a.config.cwd)}</span><Status s={a.state} /></button></li>)}</ul> : <Empty title="No agents yet">Connect Claude Code, OpenCode, Codex, Gemini or any other command line agent.</Empty>}</section>
      <section><h2>Now</h2>{running.length + queued.length ? <ul className="rows">{[...running, ...queued].map((t) => <li key={t.id}><button type="button" onClick={() => go('tasks', t.id)}><b className="clip">{t.title}</b><span className="dim grow">{t.status === 'running' ? name(t.agentId) : t.waitingOn}</span><Status s={t.status} text={t.status === 'running' ? span(Date.now() - t.startedAt!) : undefined} /></button></li>)}</ul> : <p className="dim">Nothing is running.</p>}</section>
      {recent.length > 0 && <section><h2>Recent</h2><ul className="rows">{recent.map((t) => <li key={t.id}><button type="button" onClick={() => go('tasks', t.id)}><b className="clip">{t.title}</b><span className="dim grow">{name(t.agentId)}, {ago(t.endedAt)}</span><Status s={t.status} /></button></li>)}</ul></section>}
    </div><aside>
      <section><h2>Active models</h2>{on.length ? <dl>{on.map((a) => <div key={a.config.id}><dt>{a.config.name}</dt><dd>{a.currentModel ?? 'Agent default'}</dd></div>)}</dl> : <p className="dim">Shown when an agent is connected.</p>}{providers.length > 0 && <p className="dim">{providers.length} direct model {providers.length === 1 ? 'provider' : 'providers'} set up</p>}</section>
      <section><h2>Tool connections</h2><dl><div><dt>Built in</dt><dd>{tools.filter((t) => ['builtin', 'browser', 'computer'].includes(t.source) && t.enabled).length} tools</dd></div>{sources.map((s) => <div key={s.config.id}><dt>{s.config.name}</dt><dd><Status s={s.state} /></dd></div>)}</dl><Button small onClick={() => go('tools')}>Manage tools</Button></section>
      <section><h2>System</h2>{health && <dl><div><dt>Running for</dt><dd>{span(health.uptimeMs)}</dd></div><div><dt>Core memory</dt><dd>{health.memoryMb} MB</dd></div><div><dt>Open terminals</dt><dd>{terminals.filter((t) => t.status === 'running').length}</dd></div><div><dt>Key storage</dt><dd>{{ keyring: 'System keyring', 'env-key': 'Environment key', unavailable: 'Not available' }[health.secretStorage]}</dd></div></dl>}</section>
    </aside></div></div>;
}
