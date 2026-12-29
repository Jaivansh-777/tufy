import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Emitter, TufyError, type VoiceStatus, childEnv } from '@tufy/shared';

const SCRIPT = ['voice.py', '../src/voice.py'].map((p) => path.join(import.meta.dirname, p)).find(existsSync) ?? path.join(import.meta.dirname, 'voice.py');
const IDLE_MS = 2 * 60_000;

/** Speech recognition and speech output in a local Python process. It loads on first use and unloads after two quiet minutes, because it needs over 1 GB. */
export class Voice {
  readonly onStatus = new Emitter<VoiceStatus>();
  #dir: string; #child?: ChildProcessWithoutNullStreams; #status: VoiceStatus = { state: 'off' }; #id = 0; #idle?: NodeJS.Timeout; #ready?: Promise<void>;
  #pending = new Map<number, { ok(v: any): void; no(e: Error): void }>();
  constructor(dir: string) { this.#dir = dir; }

  get installed() { return ['venv/bin/python', 'stt/tokens.txt', 'stt/encoder.int8.onnx', 'tts/kokoro-v1.0.onnx', 'tts/voices-v1.0.bin'].every((f) => existsSync(path.join(this.#dir, f))); }
  status(): VoiceStatus { return this.#child || this.#status.state === 'error' ? this.#status : { state: this.installed ? 'off' : 'missing' }; }
  #set(s: VoiceStatus) { this.#status = s; this.onStatus.emit(s); }

  start(): Promise<void> {
    if (this.#ready) return this.#ready; if (!this.installed) return Promise.reject(new TufyError('voice', process.platform === 'linux' ? 'Voice is not set up yet. Open Tufy and choose Set up voice, or type here' : 'Voice works on Linux only for now. Type here instead'));
    this.#set({ state: 'loading' }); const c = spawn(path.join(this.#dir, 'venv/bin/python'), ['-I', SCRIPT, this.#dir], { env: { ...childEnv(), MALLOC_ARENA_MAX: '2', MALLOC_TRIM_THRESHOLD_: '65536' }, stdio: ['pipe', 'pipe', 'pipe'] }); this.#child = c; let err = '';
    c.stdin.on('error', () => {}); c.stderr.on('data', (d) => { err = (err + d).slice(-1000); });
    this.#ready = new Promise((ok, no) => {
      const need = new Set(['transcribe', 'speak']);
      const gone = (why: string) => { if (this.#child !== c) return; this.#child = undefined; this.#ready = undefined; clearTimeout(this.#idle); const e = new TufyError('voice', why); for (const p of this.#pending.values()) p.no(e); this.#pending.clear(); this.#set({ state: 'error', detail: why }); no(e); };
      c.on('error', (e) => gone(e.message)); c.on('exit', () => gone(`Voice stopped. ${err.trim().split('\n').at(-1) ?? ''}`.trim()));
      createInterface({ input: c.stdout }).on('line', (l) => {
        let m: any; try { m = JSON.parse(l); } catch { return; }
        if (m.fatal) { gone(m.fatal); c.kill('SIGKILL'); return; }
        if (m.ready) { need.delete(m.ready); if (!need.size) { this.#set({ state: 'ready' }); this.#touch(); ok(); } return; }
        const p = this.#pending.get(m.id); this.#pending.delete(m.id); if (m.error) p?.no(new TufyError('voice', m.error)); else p?.ok(m.ok);
      });
    });
    this.#ready.catch(() => {}); return this.#ready;
  }
  #touch() { clearTimeout(this.#idle); this.#idle = setTimeout(() => this.stop(), IDLE_MS); this.#idle.unref(); }
  async #call<T>(op: string, args: object): Promise<T> { await this.start(); this.#touch(); return new Promise((ok, no) => { const id = ++this.#id; this.#pending.set(id, { ok, no }); this.#child!.stdin.write(JSON.stringify({ id, op, ...args }) + '\n'); }); }

  /** 16 kHz, 16-bit mono PCM as base64. */
  async transcribe(pcm: string) { return (await this.#call<{ text: string }>('transcribe', { pcm })).text; }
  speak(text: string, voice?: string) { return this.#call<{ pcm: string; rate: number }>('speak', { text, voice }); }
  /** Drops sentences that have not been spoken yet. */
  hush() { this.#child?.stdin.write('{"op":"hush"}\n'); }
  stop() { const c = this.#child; this.#child = undefined; this.#ready = undefined; clearTimeout(this.#idle); for (const p of this.#pending.values()) p.no(new TufyError('voice', 'Voice was turned off')); this.#pending.clear(); c?.kill('SIGKILL'); if (c) this.#set({ state: 'off' }); }
}
