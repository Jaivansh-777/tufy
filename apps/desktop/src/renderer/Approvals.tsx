import type { Approval, ApprovalAnswer } from '@tufy/shared';
import { act, call, useStore } from './store.ts';
import { Go, useTick } from './ui.tsx';

/** Pending questions. The panel does not block the rest of the app, and nothing here is focused by default. */
export function Approvals() {
  const list = useStore((s) => s.approvals); useTick(1000, list.length > 0); if (!list.length) return null;
  return <aside className="approvals" aria-label="Waiting for your approval" aria-live="assertive"><header><h2>{list.length === 1 ? 'Needs your approval' : `${list.length} need your approval`}</h2></header>{list.map((a) => <Card key={a.id} a={a} />)}</aside>;
}
function Card({ a }: { a: Approval }) {
  const r = a.request; const say = (answer: ApprovalAnswer) => () => act(call('approvals.answer', { id: a.id, answer })); const left = Math.max(0, Math.round((a.expiresAt - Date.now()) / 1000));
  return <section className="approval"><p className="who">{r.actor.type === 'agent' ? r.actor.name : 'Tufy'}</p><h3>{r.summary}</h3><pre>{r.resource}</pre>{a.reasons.map((x) => <p key={x} className="notice error">{x}</p>)}{r.detail && r.detail !== r.resource && <details><summary>Details</summary><pre>{r.detail}</pre></details>}<div className="answers"><Go kind="primary" run={say('allow-once')}>Allow once</Go><Go run={say('deny')}>Deny</Go></div><div className="answers more"><Go kind="ghost" small run={say('allow-session')}>Allow this until restart</Go><Go kind="ghost" small run={say('allow-always')}>Always allow this</Go></div><small className="dim">Denied automatically in {left > 90 ? `${Math.ceil(left / 60)} minutes` : `${left} seconds`}</small></section>;
}
