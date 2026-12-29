import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, MessageCircle, Maximize2, Mic, MicOff, Minus, Square, Volume2, VolumeX } from 'lucide-react';
import type { ApprovalAnswer } from '@tufy/shared';
import { Buddy, type Mood } from './Buddy.tsx';
import { act, call, loadEvents, useStore } from './store.ts';
import { Go, Icon, useTick } from './ui.tsx';
import { Ears, Mouth, sentences, plainStep } from './voice.ts';

const STOP = /^(please\s+)?(stop|stop it|stop that|cancel|cancel that|never ?mind|shut up|be quiet|quiet|enough)( please)?$/i; const FILLER = /^(u+h+|u+m+|h+m+|m+h*m*|a+h+|o+h+|huh|yeah|okay|ok|you|thank you|thanks|bye)$/i;
const plain = (s: string) => s.replace(/[.!?,]+/g, '').trim();

/** The floating assistant. An orb when idle, a small conversation when there is something to say. */
export function Widget() {
  const tasks = useStore((s) => s.tasks); const events = useStore((s) => s.events); const ask = useStore((s) => s.approvals[0]); const doing = useStore((s) => s.doing); const agents = useStore((s) => s.agents); const chosen = useStore((s) => s.settings?.chatAgent); const linked = useStore((s) => s.link === 'connected');
  const [open, setOpen] = useState(false); const [listening, setListening] = useState<'off' | 'starting' | 'on'>('off'); const [hearing, setHearing] = useState(false); const [heard, setHeard] = useState(''); const [talking, setTalking] = useState(false); const [aloud, setAloud] = useState(localStorage.getItem('aloud') !== 'off'); const [draft, setDraft] = useState(''); const [problem, setProblem] = useState<string>(); const [since] = useState(Date.now);
  const box = useRef<HTMLDivElement>(null); const face = useRef<HTMLButtonElement>(null); const log = useRef<HTMLDivElement>(null); const input = useRef<HTMLInputElement>(null); const ears = useRef<Ears>(undefined); const mouth = useRef<Mouth>(undefined); mouth.current ??= new Mouth(); const spoken = useRef({ id: '', used: 0 }); const speakNext = useRef(aloud); speakNext.current = aloud;

  const chats = tasks.filter((t) => t.chat && t.createdAt >= since).sort((a, b) => a.createdAt - b.createdAt).slice(-6); const chat = chats.at(-1); const other = tasks.find((t) => t.status === 'running' && !t.chat); const task = chat?.status === 'running' || chat?.status === 'queued' ? chat : other ?? chat; const busy = task?.status === 'running' || task?.status === 'queued';
  const replyOf = useCallback((id: string) => (events[id] ?? []).filter((e) => e.event.type === 'text').map((e) => (e.event as { text: string }).text).join(''), [events]);
  const partner = agents.find((a) => a.config.id === chosen && a.state !== 'disconnected') ?? agents.find((a) => a.state !== 'disconnected');
  const [glad, setGlad] = useState(false); const last = useRef<string>(undefined); useEffect(() => { const was = last.current; last.current = task?.status; if (was !== 'running' || task?.status !== 'succeeded') return; setGlad(true); const t = setTimeout(() => setGlad(false), 2400); return () => clearTimeout(t); }, [task?.status]);
  const mood: Mood = ask ? 'asking' : hearing ? 'listening' : talking ? 'speaking' : busy ? (doing && doing.at >= (task?.startedAt ?? Infinity) ? 'working' : 'thinking') : listening === 'on' ? 'listening' : glad ? 'happy' : 'idle';
  useTick(1000, busy);

  const send = useCallback(async (text: string) => {
    const t = text.trim(); if (!t) return; mouth.current!.hush(); setProblem(undefined); setHeard('');
    if (STOP.test(plain(t))) { const n = await act(call('tasks.list')); await Promise.all((n ?? []).filter((x) => x.status === 'running' || x.status === 'queued').map((x) => call('tasks.cancel', { id: x.id }).catch(() => {}))); return; }
    try { await call('chat.send', { text: t }); setOpen(true); } catch (e) { setProblem((e as Error).message); setOpen(true); }
  }, []);
  const sleep = useCallback(() => { ears.current?.close(); ears.current = undefined; setListening('off'); setHearing(false); setHeard(''); face.current?.style.setProperty('--level', '0'); }, []);
  const warm = useRef(0); const prepare = useCallback(() => { if (Date.now() - warm.current < 60_000) return; warm.current = Date.now(); void call('chat.prepare').catch(() => {}); }, []);
  useEffect(() => { if (open && linked) prepare(); }, [open, linked]);
  const tools = useStore((s) => s.tools); const live = useRef(false); live.current = busy || talking;
  const listen = useCallback(async () => {
    if (ears.current) return sleep(); prepare(); setOpen(true); setProblem(undefined); setListening('starting');
    const e = new Ears({
      onSpeech: () => { setHearing(true); mouth.current!.hush(); }, onMuted: (m) => setProblem(m ? 'Your microphone is muted. Unmute it in your sound settings, or type here.' : undefined), onPartial: setHeard, onLevel: (v) => face.current?.style.setProperty('--level', String(Math.min(1, v * 9))), onError: (x) => setProblem(x.message), onQuiet: () => { if (!live.current) sleep(); },
      onFinal: (t) => { setHearing(false); setHeard(''); if (t && !FILLER.test(plain(t))) void send(t); },
    }, () => mouth.current!.speaking); ears.current = e;
    try { await Promise.all([call('voice.start'), e.open()]); if (ears.current === e) setListening('on'); } catch (x) { sleep(); setProblem((x as Error).name === 'NotFoundError' ? 'No microphone was found' : (x as Error).message); }
  }, [send, sleep, prepare]);

  useEffect(() => { mouth.current!.onChange = setTalking; const off = [window.tufy.onTalk(() => void listen()), window.tufy.onChat(() => { setOpen(true); setTimeout(() => input.current?.focus(), 80); })]; return () => off.forEach((f) => f()); }, [listen]);
  useEffect(() => { for (const t of chats) void loadEvents(t.id); }, [chats.map((t) => t.id).join()]);
  // Speaks each sentence as soon as it is complete.
  useEffect(() => {
    if (!chat || !linked) return; const s = spoken.current; if (s.id !== chat.id) { s.id = chat.id; s.used = 0; } const text = replyOf(chat.id); const later = (events[chat.id] ?? []).at(-1)?.event.type !== 'text'; const { ready, used } = sentences(text.slice(s.used), later || !['running', 'queued'].includes(chat.status)); s.used += used;
    if (speakNext.current && listening !== 'off') for (const r of ready) mouth.current!.say(r);
  }, [events, chat?.id, chat?.status]);
  useEffect(() => { if (ask && speakNext.current && listening !== 'off') mouth.current!.say('I need your okay for this one.'); if (ask) setOpen(true); }, [ask?.id]);
  useEffect(() => { if (busy) setOpen(true); }, [task?.id, busy]);
  // Closes by itself once the work is done and nobody is talking.
  useEffect(() => { if (!open || busy || ask || talking || listening !== 'off' || draft || problem) return; const t = setTimeout(() => { if (!document.hasFocus()) setOpen(false); }, 15_000); return () => clearTimeout(t); }, [open, busy, ask, talking, listening, draft, problem]);
  useEffect(() => { const size = () => { const b = box.current; if (b) window.tufy.widget({ visible: linked, width: b.offsetWidth, height: b.offsetHeight }); }; size(); const o = new ResizeObserver(size); o.observe(box.current!); return () => o.disconnect(); }, [linked, open]);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [events, heard, chats.length, open]);

  const answer = (a: ApprovalAnswer) => () => act(call('approvals.answer', { id: ask!.id, answer: a })); const stop = () => { mouth.current!.hush(); void send('stop'); };
  const secs = task?.startedAt ? Math.max(0, Math.round((Date.now() - task.startedAt) / 1000)) : 0; const step = mood === 'working' || (busy && mood !== 'thinking') ? (doing ? plainStep(doing.text, tools) : 'Thinking') : 'Thinking';
  const status = { idle: partner ? 'Ask me anything' : 'Connect an agent first', listening: listening === 'starting' ? 'Waking up' : hearing ? 'Listening' : busy ? step : 'Go ahead', thinking: 'Thinking', working: step, speaking: busy ? step : 'Speaking', asking: 'Needs your okay', happy: 'All done!', asleep: '' }[mood];
  const orb = <button type="button" ref={face} className="orb" style={{ '--level': 0 } as CSSProperties} aria-label={listening === 'off' ? 'Talk to Tufy' : 'Stop listening'} title={listening === 'off' ? 'Click to talk' : 'Click to stop listening'} onPointerEnter={prepare} onContextMenu={(e) => { e.preventDefault(); window.tufy.widgetMenu(); }} onClick={() => void listen()}><Buddy mood={mood} /></button>;
  if (!open) return <div className="dock" ref={box}>{orb}<button type="button" className="peek" aria-label="Open chat" title="Type instead" onClick={() => { setOpen(true); setTimeout(() => input.current?.focus(), 80); }}><MessageCircle size={11} /></button></div>;
  return <div className="chat" ref={box}>{orb}<div className="sheet">
    <header><div className="grow"><b className="clip">{status}</b>{busy && <small className="clip">{`${secs}s`}</small>}</div><Icon label={aloud ? 'Mute replies' : 'Speak replies'} onClick={() => { const v = !aloud; setAloud(v); localStorage.setItem('aloud', v ? 'on' : 'off'); if (!v) mouth.current!.hush(); }}>{aloud ? <Volume2 size={15} /> : <VolumeX size={15} />}</Icon><Icon label="Open Tufy" onClick={() => window.tufy.showMain()}><Maximize2 size={14} /></Icon><Icon label="Shrink" onClick={() => { sleep(); mouth.current!.hush(); setOpen(false); }}><Minus size={15} /></Icon></header>
    {(chats.length > 0 || heard || problem || other) && <div className="log" ref={log} aria-live="polite">
      {other && <p className="it dim">Working on: {other.title}</p>}
      {chats.map((t) => { const r = replyOf(t.id).trim(); return <div key={t.id}><p className="me">{t.prompt}</p>{r && <p className="it">{r}</p>}{t.status === 'failed' && <p className="it bad">{t.error}</p>}</div>; })}
      {heard && <p className="me live">{heard}</p>}{problem && <p className="it bad" role="alert">{problem}</p>}
    </div>}
    {ask && <section className="okay"><b>{ask.request.summary}</b><pre>{ask.request.resource}</pre>{ask.reasons.map((r) => <p key={r} className="bad">{r}</p>)}<div><Go small kind="primary" run={answer('allow-once')}>Allow once</Go><Go small run={answer('deny')}>Deny</Go></div></section>}
    <form onSubmit={(e) => { e.preventDefault(); void send(draft); setDraft(''); }}><input ref={input} aria-label="Message" placeholder={busy ? 'Add or change something' : 'Message'} value={draft} onChange={(e) => setDraft(e.target.value)} />
      {draft.trim() ? <button type="submit" className="round" aria-label="Send"><ArrowUp size={16} /></button> : <>{busy && <button type="button" className="round stopper" aria-label="Stop" title="Stop" onClick={stop}><Square size={11} fill="currentColor" /></button>}<button type="button" className={`round ${listening === 'off' ? 'quiet' : ''}`} aria-label={listening === 'off' ? 'Turn on microphone' : 'Turn off microphone'} aria-pressed={listening !== 'off'} onClick={() => void listen()}>{listening === 'off' ? <MicOff size={15} /> : <Mic size={15} />}</button></>}</form>
  </div></div>;
}
