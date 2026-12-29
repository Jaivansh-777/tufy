import { useEffect, useState } from 'react';
import type { AgentSnapshot, SetupItem } from '@tufy/shared';
import { act, call, refresh, toast, useStore } from '../store.ts';
import { Button, Field, Go } from '../ui.tsx';

const PROVIDERS = [['anthropic', 'Anthropic'], ['openai', 'OpenAI'], ['google', 'Google Gemini'], ['openrouter', 'OpenRouter']] as const; type Provider = (typeof PROVIDERS)[number][0];
const KNOWN = ['claude-code', 'opencode', 'antigravity', 'gemini', 'codex'];
const Progress = ({ item, what }: { item?: SetupItem; what: string }) => (item?.state === 'working' ? <div className="progress" role="progressbar" aria-label={what} aria-valuenow={Math.round((item.progress ?? 0) * 100)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${(item.progress ?? 0) * 100}%` }} /><span>{Math.round((item.progress ?? 0) * 100)}%</span></div> : null);

/** What a new user sees. `onBusy` keeps this open while the agent it adds is still being set up. */
export function Welcome({ onBusy }: { onBusy(busy: boolean): void }) {
  const { setup, adapters } = useStore((s) => s); const [busy, setBusy] = useState(false); const [provider, setProvider] = useState<Provider>('anthropic'); const [key, setKey] = useState(''); const [made, setMade] = useState<AgentSnapshot>(); const [model, setModel] = useState('');
  useEffect(() => { void refresh.setup().catch(() => {}); }, []);
  const mine = adapters.filter((a) => KNOWN.includes(a.preset) && a.installed); const oc = setup?.opencode; const mb = setup?.downloadMb.opencode ?? 0; const get = oc?.state === 'missing' || oc?.state === 'error';
  const work = async (f: () => Promise<void>) => { setBusy(true); onBusy(true); try { await f(); } catch (e) { toast((e as Error).message, 'error'); onBusy(false); } finally { setBusy(false); } };
  const ready = () => { onBusy(false); toast('Ready. Click the mascot to talk or type'); };
  const free = () => work(async () => { await call('setup.install', { what: 'opencode' }); await call('setup.connect', { preset: 'opencode' }); ready(); });
  const use = (preset: string) => work(async () => { await call('setup.connect', { preset }); ready(); });
  const paid = () => work(async () => { await call('setup.install', { what: 'opencode' }); const a = await call('setup.connect', { preset: 'opencode', provider, key }); setKey(''); const m = a.models?.filter((x) => x.id.startsWith(`${provider}/`)) ?? []; if (!m.length) { await call('agents.remove', { id: a.config.id }); throw new Error('OpenCode found no models for this key'); } setMade(a); setModel(m[0]!.id); });
  const choose = () => work(async () => { const { id } = (await call('agents.save', { ...made!.config, model })).config; await call('agents.connect', { id }); ready(); });
  if (made) return <section className="welcome"><h2>Choose a model</h2><p className="dim">Your provider charges for what you use. You can change this later under Agents.</p><div className="way"><Field label="Model"><select value={model} onChange={(e) => setModel(e.target.value)}>{made.models?.filter((x) => x.id.startsWith(`${provider}/`)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field><Go kind="primary" run={choose}>Use this model</Go></div></section>;
  return <section className="welcome"><h2>Which AI should Tufy use?</h2>
    <div className="way"><div><h3>Start free</h3><p>OpenCode with a free model. No account and no key. What you ask, and pages it reads for you, are sent to OpenCode.</p><Progress item={oc} what="Downloading OpenCode" />{oc?.state === 'error' && <p className="bad" role="alert">{oc.detail}</p>}</div><Button kind="primary" disabled={busy || !oc || oc.state === 'unsupported'} onClick={() => void free()}>{oc?.state === 'working' ? 'Downloading' : get ? `Download and start, ${mb} MB` : 'Start free'}</Button></div>
    <div className="way"><div><h3>Use an agent I have</h3><p>{mine.length ? 'Found on this computer. Tufy uses its existing sign-in.' : 'None found. Install Claude Code, OpenCode, Codex or Gemini CLI, then open Tufy again.'}</p></div><div className="actions">{mine.map((a) => <Button key={a.preset} disabled={busy} onClick={() => void use(a.preset)}>{a.label}</Button>)}</div></div>
    <form className="way" onSubmit={(e) => { e.preventDefault(); void paid(); }}><div><h3>Use my API key</h3><p>Runs through OpenCode{get ? `, which is downloaded first (${mb} MB)` : ''}. The key is encrypted and stays on this computer.</p><div className="join"><select aria-label="Provider" value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>{PROVIDERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select><input type="password" autoComplete="off" aria-label="API key" placeholder="API key" value={key} onChange={(e) => setKey(e.target.value)} /></div></div><Button type="submit" disabled={busy || key.trim().length < 8}>Connect</Button></form>
  </section>;
}

export function VoiceSetup() {
  const v = useStore((s) => s.setup?.voice); useEffect(() => { void refresh.setup().catch(() => {}); }, []); if (!v || v.state === 'ready' || v.state === 'unsupported') return null;
  return <section className="welcome"><div className="way"><div><h3>Talk to Tufy</h3><p>Speech runs on this computer, and your voice never leaves it. The download is about 1.2 GB and needs Python 3.</p><Progress item={v} what="Setting up voice" />{v.state === 'error' && <p className="bad" role="alert">{v.detail}</p>}</div><Button disabled={v.state === 'working'} onClick={() => void act(call('setup.install', { what: 'voice' }), 'Voice is ready. Click the mascot and talk')}>{v.state === 'working' ? 'Setting up' : 'Set up voice'}</Button></div></section>;
}
