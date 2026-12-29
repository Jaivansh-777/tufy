import { type ButtonHTMLAttributes, Component, type ReactNode, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { AgentState, TaskStatus, ToolSourceStatus } from '@tufy/shared';

export function Button({ kind = 'plain', small, className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'plain' | 'primary' | 'danger' | 'ghost'; small?: boolean }) { return <button type="button" {...p} className={`btn ${kind} ${small ? 'small' : ''} ${className}`} />; }
export function Icon({ label, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) { return <button type="button" aria-label={label} title={label} {...p} className={`icon ${p.className ?? ''}`} />; }
/** Button that waits for its action, so nothing can be sent twice. */
export function Go({ run, children, ...p }: Omit<Parameters<typeof Button>[0], 'onClick'> & { run: () => Promise<unknown> }) { const [busy, setBusy] = useState(false); const live = useRef(true); useEffect(() => { live.current = true; return () => { live.current = false; }; }, []); return <Button {...p} disabled={busy || p.disabled} aria-busy={busy} onClick={async () => { setBusy(true); try { await run(); } finally { if (live.current) setBusy(false); } }}>{children}</Button>; }

const TONE: Record<string, string> = { idle: 'ok', busy: 'run', running: 'run', connecting: 'run', connected: 'ok', error: 'bad', failed: 'bad', succeeded: 'ok', queued: 'wait', interrupted: 'warn', cancelled: 'off', disconnected: 'off', disabled: 'off', exited: 'off', restored: 'off' };
const WORD: Record<string, string> = { idle: 'Ready', busy: 'Working', succeeded: 'Done', queued: 'Waiting', disconnected: 'Not connected', disabled: 'Off', restored: 'Closed', interrupted: 'Interrupted' };
export function Status({ s, text }: { s: AgentState | TaskStatus | ToolSourceStatus['state'] | 'running' | 'exited' | 'restored'; text?: string }) { return <span className={`status ${TONE[s]}`}><i />{text ?? WORD[s] ?? s[0]!.toUpperCase() + s.slice(1)}</span>; }

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) { return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>; }
export function Segments<T extends string>({ value, options, onChange, label }: { value: T; options: [NoInfer<T>, string][]; onChange(v: NoInfer<T>): void; label: string }) { return <div className="segments" role="radiogroup" aria-label={label}>{options.map(([v, t]) => <button type="button" key={v} role="radio" aria-checked={v === value} onClick={() => onChange(v)}>{t}</button>)}</div>; }
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) { return <div className="empty"><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>; }
export function Head({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) { return <header className="head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="actions">{children}</div></header>; }

export function Dialog({ title, onClose, children, wide }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null); useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return <dialog ref={ref} className={wide ? 'wide' : ''} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}><header><h2>{title}</h2><Icon label="Close" onClick={onClose}><X size={16} /></Icon></header>{children}</dialog>;
}
export class Boundary extends Component<{ children: ReactNode; name: string }, { error?: Error }> {
  override state: { error?: Error } = {}; static getDerivedStateFromError(error: Error) { return { error }; }
  override render() { return this.state.error ? <Empty title={`${this.props.name} stopped working`} action={<Button onClick={() => this.setState({ error: undefined })}>Try again</Button>}>{this.state.error.message}. The rest of Tufy is not affected.</Empty> : this.props.children; }
}
export const ago = (t?: number) => { if (!t) return ''; const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : new Date(t).toLocaleDateString(); };
export const span = (ms: number) => { const s = Math.round(ms / 1000); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`; };
export const short = (p: string) => p.replace(/^\/home\/[^/]+/, '~');
/** Waits, and keeps waiting while nobody can see the window. */
export async function pause(ms: number) { await new Promise((r) => setTimeout(r, ms)); while (document.hidden) await new Promise<void>((r) => document.addEventListener('visibilitychange', () => r(), { once: true })); }
export function useTick(ms: number, on = true) { const [, f] = useState(0); useEffect(() => { if (!on) return; const t = setInterval(() => f((x) => x + 1), ms); return () => clearInterval(t); }, [ms, on]); }
