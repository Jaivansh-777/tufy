import { useEffect, useRef, useState } from 'react';

export type Mood = 'idle' | 'listening' | 'thinking' | 'working' | 'speaking' | 'asking' | 'happy' | 'asleep';

/** What it does by itself, with how long each takes. Between these it only breathes, and it stops that too while it sleeps. */
const ACTS = { blink: 170, twitch: 500, tilt: 1500, peek: 2000, hop: 900, stretch: 1500, dance: 1900, hello: 1500, yawn: 1700, snore: 2400 }; type Act = keyof typeof ACTS;
const IDLE: Act[] = ['blink', 'blink', 'peek', 'tilt', 'twitch', 'hop', 'stretch', 'dance', 'hello']; const NAP = 75_000; const pickOne = <T,>(a: T[], not?: T) => { const b = a.filter((x) => x !== not); return b[Math.floor(Math.random() * b.length)]!; };

/** The mascot. It lives a little when nothing happens, dozes off after a while, looks towards the pointer, and likes being stroked. */
export function Buddy({ mood }: { mood: Mood }) {
  const svg = useRef<SVGSVGElement>(null); const [asleep, setAsleep] = useState(false); const [petted, setPetted] = useState(false); const awake = useRef(0); const shown = mood === 'idle' && asleep ? 'asleep' : mood;
  const act = (name: Act) => { const s = svg.current; if (!s || matchMedia('(prefers-reduced-motion: reduce)').matches) return; s.classList.remove(`a-${name}`); void s.getBoundingClientRect(); s.classList.add(`a-${name}`); setTimeout(() => s.classList.remove(`a-${name}`), ACTS[name]); };
  useEffect(() => { setAsleep(false); awake.current = Date.now(); }, [mood]);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>, last: Act | undefined;
    const next = (ms: number) => { t = setTimeout(() => {
      if (shown === 'asleep') { act('snore'); return next(6000); }
      if (shown === 'idle' && Date.now() - awake.current > NAP) { act('yawn'); t = setTimeout(() => setAsleep(true), ACTS.yawn); return; }
      const a: Act = shown === 'idle' ? pickOne(IDLE, last === 'blink' ? undefined : last) : pickOne(['blink', 'blink', 'twitch']); if (shown !== 'happy') act(a); last = a; next(ACTS[a] + 1300 + Math.random() * 2600);
    }, ms); }; next(shown === 'idle' ? 1200 : 2500); return () => clearTimeout(t);
  }, [shown]);
  // Moves at 30 frames a second instead of the screen's full rate, which is several times cheaper and looks the same at this size.
  useEffect(() => { const s = svg.current!; const from = new WeakMap<Animation, number>(); let t: ReturnType<typeof setTimeout>; const tick = () => { const all = s.getAnimations({ subtree: true }); for (const a of all) { if (!(a instanceof CSSAnimation)) continue; let f = from.get(a); if (f === undefined) { f = performance.now(); from.set(a, f); a.pause(); } a.currentTime = performance.now() - f; } t = setTimeout(tick, all.length ? 33 : 150); }; tick(); return () => clearTimeout(t); }, []);
  // Breathing, about ten small steps a second. A CSS animation would redraw at the screen's full rate all day.
  useEffect(() => { if (shown !== 'idle' || matchMedia('(prefers-reduced-motion: reduce)').matches) return; const t = setInterval(() => svg.current?.style.setProperty('--b', ((1 - Math.cos((Date.now() / 3400) * 2 * Math.PI)) / 2).toFixed(2)), 100); return () => clearInterval(t); }, [shown]);
  // Stroking: the pointer moves back and forth over it.
  useEffect(() => { if (!petted) return; const t = setTimeout(() => setPetted(false), 1800); return () => clearTimeout(t); }, [petted]);
  const stroke = useRef({ x: 0, dir: 0, turns: 0, at: 0 }); const onStroke = (e: { clientX: number }) => { const k = stroke.current; const now = Date.now(); if (now - k.at > 700) k.turns = 0; const dir = Math.sign(e.clientX - k.x); if (Math.abs(e.clientX - k.x) < 4) return; if (dir !== k.dir) k.turns++; k.x = e.clientX; k.dir = dir; k.at = now; if (k.turns >= 4 && mood === 'idle') { k.turns = 0; setPetted(true); } };
  useEffect(() => {
    const look = (e: PointerEvent) => { const s = svg.current; if (!s) return; const r = s.getBoundingClientRect(); const dx = e.clientX - r.x - r.width / 2, dy = e.clientY - r.y - r.height / 2, d = Math.max(30, Math.hypot(dx, dy)); s.style.setProperty('--gx', `${(dx / d) * 2.6}px`); s.style.setProperty('--gy', `${(dy / d) * 2.2}px`); awake.current = Date.now(); setAsleep(false); };
    const away = () => { svg.current?.style.setProperty('--gx', '0px'); svg.current?.style.setProperty('--gy', '0px'); };
    addEventListener('pointermove', look); document.documentElement.addEventListener('pointerleave', away); return () => { removeEventListener('pointermove', look); document.documentElement.removeEventListener('pointerleave', away); };
  }, []);
  const eye = (x: number) => <g transform={`translate(${x} 55)`}><g className="eye"><ellipse rx="6" ry="7.6" fill="#38180a" /><circle cx="-1.9" cy="-2.9" r="2.5" fill="#fff" /><circle cx="2" cy="2.8" r="1.15" fill="#fff" opacity=".85" /></g><path className="shut" d="M-6 0q6 5 12 0" /><path className="glad" d="M-6 2.5q6-9 12 0" /></g>;
  return <svg ref={svg} className={`buddy m-${shown}${petted ? ' petted' : ''}`} onPointerMove={onStroke} viewBox="0 0 100 100" aria-hidden="true">
    <defs><radialGradient id="fur" cx=".36" cy=".26" r=".85"><stop offset="0" stopColor="#ffd2a3" /><stop offset=".5" stopColor="#ffa95e" /><stop offset="1" stopColor="#f2843a" /></radialGradient></defs>
    <ellipse className="shade" cx="50" cy="93" rx="25" ry="3.2" fill="#000" opacity=".16" />
    <g className="whole">
      <g className="feet" fill="#e8772f"><ellipse cx="39" cy="88" rx="8" ry="4.6" /><ellipse cx="61" cy="88" rx="8" ry="4.6" /></g>
      <g className="bounce">
        <g className="ear left"><circle cx="29" cy="31" r="10.5" fill="#f7954a" /><circle cx="29.6" cy="32" r="5.6" fill="#ffc3a6" /></g><g className="ear right"><circle cx="71" cy="31" r="10.5" fill="#f7954a" /><circle cx="70.4" cy="32" r="5.6" fill="#ffc3a6" /></g>
        <path d="M50 21C73 21 85 37 85 58S71 89 50 89 15 79 15 58 27 21 50 21Z" fill="url(#fur)" /><ellipse cx="37" cy="33" rx="10" ry="5" fill="#fff" opacity=".38" transform="rotate(-24 37 33)" />
        <path className="tuft" d="M49 22c-1-6 2-9 6-9-2 2-2 4-1 5 2-1 4-1 5 1-4 0-6 2-7 4z" fill="#f7954a" />
        <g className="face"><ellipse cx="26.5" cy="65" rx="6" ry="4" fill="#ff6f61" opacity=".5" /><ellipse cx="73.5" cy="65" rx="6" ry="4" fill="#ff6f61" opacity=".5" />{eye(37)}{eye(63)}
          <path className="brows" d="M31 42l8-3M69 42l-8-3" /><path className="smile" d="M44.5 65q2.75 4 5.5 0q2.75 4 5.5 0" /><g className="open"><ellipse cx="50" cy="68" rx="5" ry="5" fill="#6b2413" /><ellipse cx="50" cy="70.6" rx="3" ry="2" fill="#ff8f80" /></g></g>
        <g className="laptop"><rect x="29" y="69" width="42" height="24" rx="4.5" fill="#fffaf4" stroke="#e3d2c0" strokeWidth="1.2" /><path d="M50 85.5c-5-3.2-6-7.4-3-7.8 1.800-.2 2.700 1.100 3 2 .3-.9 1.200-2.200 3-2 3 .4 2 4.600-3 7.800z" fill="#ff8a5c" /></g>
        <g className="hand left"><ellipse cx="15" cy="70" rx="8" ry="7.2" /></g><g className="hand right"><ellipse cx="85" cy="70" rx="8" ry="7.2" /></g>
      </g>
    </g>
    <g className="hearts" fill="#ff6f7d">{[[22, 20, 1], [80, 14, 0.8], [62, 6, 0.65]].map(([x, y, k], n) => <g key={n} transform={`translate(${x} ${y}) scale(${k})`}><path d="M0 6C-8 1-7-6-3-6-1-6 0-4 0-3 0-4 1-6 3-6 7-6 8 1 0 6Z" /></g>)}</g>
    <g className="zzz"><text x="74" y="24" fontSize="13">z</text><text x="84" y="13" fontSize="9">z</text></g><g className="dots"><circle cx="76" cy="16" r="2.600" /><circle cx="84" cy="13" r="3.200" /><circle cx="93" cy="9" r="3.800" /></g>
    <g className="stars"><path d="M10 26l1.800 4.200L16 32l-4.200 1.800L10 38l-1.800-4.200L4 32l4.200-1.800z" /><path d="M90 16l1.800 4.200L96 22l-4.200 1.800L90 28l-1.800-4.200L84 22l4.200-1.800z" /></g><g className="mark"><circle cx="86" cy="15" r="9.500" /><path d="M86 9.500v6.500M86 19.800v.2" /></g>
  </svg>;
}
