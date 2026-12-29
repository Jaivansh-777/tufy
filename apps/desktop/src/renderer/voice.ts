import { call } from './store.ts';

export interface Turns { onPartial(text: string): void; onFinal(text: string): void; onSpeech(): void; onLevel(level: number): void; onError(e: Error): void; onQuiet(): void; /** Only pure silence arrives, which no working microphone produces. */ onMuted(muted: boolean): void }
const FRAME_MS = 32; const END_MS = 650; const MIN_MS = 200; const SLEEP_MS = 90_000;
const b64 = (frames: Int16Array[]) => { const all = new Uint8Array(frames.reduce((n, f) => n + f.byteLength, 0)); let o = 0; for (const f of frames) { all.set(new Uint8Array(f.buffer, f.byteOffset, f.byteLength), o); o += f.byteLength; } let s = ''; for (let i = 0; i < all.length; i += 0x8000) s += String.fromCharCode(...all.subarray(i, i + 0x8000)); return btoa(s); };

/** Decides when someone is speaking, from loudness relative to the room. Kept apart from the audio plumbing so it can be tested. */
export class Turn {
  #floor = 0.004; #loud = 0; #quiet = 0; speaking = false;
  /** `echo` raises the bar while Tufy itself is talking. */
  push(rms: number, echo: boolean): 'start' | 'end' | undefined {
    const bar = Math.max(this.#floor * 3, 0.012) * (echo ? 2.2 : 1);
    if (rms > bar) { this.#loud += FRAME_MS; this.#quiet = 0; } else { this.#quiet += FRAME_MS; if (!this.speaking) this.#loud = Math.max(0, this.#loud - FRAME_MS); this.#floor += (Math.max(rms, 0.0008) - this.#floor) * (rms < this.#floor ? 0.2 : 0.02); }
    if (!this.speaking && this.#loud >= (echo ? 260 : 96)) { this.speaking = true; return 'start'; }
    if (this.speaking && this.#quiet >= END_MS) { this.speaking = false; this.#loud = 0; return 'end'; } return undefined;
  }
}

/** The microphone. Only on after a click, and it switches itself off after a quiet minute and a half. */
export class Ears {
  #ctx?: AudioContext; #stream?: MediaStream; #on: Turns; #echo: () => boolean; #closed = false;
  constructor(on: Turns, echo: () => boolean) { this.#on = on; this.#echo = echo; }
  async open() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); if (this.#closed) return stream.getTracks().forEach((t) => t.stop()); this.#stream = stream;
    const ctx = new AudioContext(); this.#ctx = ctx; await ctx.audioWorklet.addModule('./mic.js'); const node = new AudioWorkletNode(ctx, 'mic', { numberOfOutputs: 0 }); ctx.createMediaStreamSource(stream).connect(node);
    const turn = new Turn(); let frames: Int16Array[] = []; const before: Int16Array[] = []; let partial = false, turnId = 0, silent = 0, dead = 0;
    node.port.onmessage = ({ data }: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
      const f = new Int16Array(data.pcm); const e = turn.push(data.rms, this.#echo()); this.#on.onLevel(data.rms); if (data.rms > 0) { if (dead >= 1500) this.#on.onMuted(false); dead = 0; } else if (dead < 1500 && (dead += FRAME_MS) >= 1500) this.#on.onMuted(true);
      if (e === 'start') { frames = [...before]; turnId++; this.#on.onSpeech(); }
      if (turn.speaking || e === 'end') { frames.push(f); silent = 0; } else { before.push(f); if (before.length > 25) before.shift(); silent += FRAME_MS; if (silent > SLEEP_MS) { silent = 0; this.#on.onQuiet(); } }
      // Words appear while you talk: the sentence so far is read again and again.
      if (turn.speaking && !partial && frames.length % 16 === 0 && frames.length > 16) { partial = true; const id = turnId; void call('voice.transcribe', { pcm: b64(frames) }).then((t) => { if (id === turnId && turn.speaking && t) this.#on.onPartial(t); }).catch(() => {}).finally(() => { partial = false; }); }
      if (e === 'end' || frames.length > 1800) { const said = frames; frames = []; if (said.length * FRAME_MS - END_MS < MIN_MS) return this.#on.onFinal(''); void call('voice.transcribe', { pcm: b64(said) }).then((t) => this.#on.onFinal(t)).catch(this.#on.onError); }
    };
  }
  close() { this.#closed = true; this.#stream?.getTracks().forEach((t) => t.stop()); void this.#ctx?.close(); }
}

export const speakable = (s: string) => s.replace(/```[\s\S]*?```/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, 'the link').replace(/[*_`#>|]+/g, '').replace(/\s+/g, ' ').trim();
/** Splits finished sentences off a growing text, so speech starts before the answer is complete. */
export function sentences(text: string, done: boolean): { ready: string[]; used: number } {
  const ready: string[] = []; let used = 0; for (const m of text.matchAll(/(?:[^.!?।\n]|[.!?।](?![.!?।]*["')\]]*(?:\s|$)))*(?:[.!?।]+["')\]]*(?=\s|$)|\n+)/g)) { if (!done && m.index + m[0].length === text.length && !/\n$/.test(m[0])) break; ready.push(m[0]); used = m.index + m[0].length; }
  if (done && used < text.length) { ready.push(text.slice(used)); used = text.length; } return { ready: ready.map(speakable).filter((s) => /[\p{L}\p{N}]/u.test(s)), used };
}

/** Speaks sentences in order. Each one is prepared while the previous one plays. */
export class Mouth {
  #ctx?: AudioContext; #at = 0; #run = 0; #chain: Promise<void> = Promise.resolve(); #sources = new Set<AudioBufferSourceNode>(); #waiting = 0; onChange?: (speaking: boolean) => void;
  get speaking() { return this.#sources.size > 0; }
  say(text: string) {
    const run = this.#run; this.#waiting++; const audio = call('voice.speak', { text: text.slice(0, 600) }); audio.catch(() => {});
    this.#chain = this.#chain.then(async () => {
      try {
        const a = await audio; if (run !== this.#run) return; const bytes = Uint8Array.from(atob(a.pcm), (c) => c.charCodeAt(0)); const pcm = new Int16Array(bytes.buffer); const ctx = (this.#ctx ??= new AudioContext()); const buf = ctx.createBuffer(1, pcm.length, a.rate); const ch = buf.getChannelData(0); for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i]! / 32768;
        const s = ctx.createBufferSource(); s.buffer = buf; s.connect(ctx.destination); this.#at = Math.max(this.#at, ctx.currentTime + 0.02); s.start(this.#at); this.#at += buf.duration; this.#sources.add(s); this.onChange?.(true); s.onended = () => { this.#sources.delete(s); if (!this.#sources.size) this.onChange?.(false); };
      } catch { /* cancelled or voice is off; the words are on screen */ } finally { this.#waiting--; }
    });
  }
  hush() { this.#run++; this.#at = 0; for (const s of this.#sources) { s.onended = null; s.stop(); } const had = this.#sources.size > 0; this.#sources.clear(); if (had) this.onChange?.(false); if (this.#waiting) void call('voice.hush').catch(() => {}); }
}

/** Turns what an agent reports, such as "MCP Tool chrome_open" or a long path, into words a person would use. */
export function plainStep(text: string, tools: { id: string; name: string }[]) {
  const t = tools.find((x) => new RegExp(`(^|[^a-z])${x.id}([^a-z]|$)`).test(text)); if (t) return t.name; return /^\S*\/\S+$/.test(text) ? `Reading ${text.split('/').pop()}` : text;
}
