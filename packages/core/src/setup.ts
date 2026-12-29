import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { findExecutable } from '@tufy/agent-runtime';
import { Emitter, type SetupItem, type SetupStatus, TufyError, childEnv, errorMessage } from '@tufy/shared';
import { GROUP, killGroup } from '@tufy/shared/process';
import type { Voice } from '@tufy/voice';

/** The exact OpenCode release Tufy was tested with. A download with another checksum is thrown away. */
const VERSION = 'v2.7.0'; const BASE = `https://github.com/anomalyco/opencode/releases/download/${VERSION}/`;
const BUILDS: Record<string, { file: string; size: number; sha256: string }> = {
  'linux-x64': { file: 'opencode-linux-x64-baseline.tar.gz', size: 131118988, sha256: 'da3079ad0a80fa2c4c751ac5a14e1d6f7877f2529cbc417a039fe563e7171c60' },
  'linux-arm64': { file: 'opencode-linux-arm64.tar.gz', size: 128954484, sha256: '15ed34ebf68256a86b808ccbd99d32e9ab654186487c06d8199acb662edb498a' },
  'win32-x64': { file: 'opencode-windows-x64-baseline.zip', size: 132624139, sha256: '1f908035437f885563af1c1613b9f23d6bb88b10ce758acf3b1bc6666700b469' },
  'win32-arm64': { file: 'opencode-windows-arm64.zip', size: 125300303, sha256: '72c504b5b96a5bb300c0603dd97d223ebd289a9f48e38c0cd08755eca74b1b71' },
};
const VOICE_BYTES = 1_200_000_000; const VOICE_SCRIPT = ['voice-setup.sh', '../../../scripts/voice-setup.sh'].map((p) => path.join(import.meta.dirname, p)).find(existsSync);

/** Downloads what a new user may be missing. Nothing is downloaded until the user asks for it. */
export class Setup {
  readonly onStatus = new Emitter<SetupStatus>(); #data: string; #bin: string; #voice: Voice; #busy = new Map<string, Promise<void>>(); #now: Partial<Record<'opencode' | 'voice', SetupItem>> = {}; #pid?: number; #stop = new AbortController();
  constructor(dataDir: string, voice: Voice) {
    this.#data = dataDir; this.#voice = voice; this.#bin = path.join(dataDir, 'bin');
    // Last, so a version the user installed wins.
    const parts = (process.env.PATH ?? '').split(path.delimiter); if (!parts.includes(this.#bin)) process.env.PATH = [...parts.filter(Boolean), this.#bin].join(path.delimiter);
  }
  status(): SetupStatus {
    const build = BUILDS[`${process.platform}-${process.arch}`]; const missing = (ok: boolean): SetupItem => ({ state: ok ? 'missing' : 'unsupported' });
    return { opencode: this.#now.opencode ?? (findExecutable('opencode') ? { state: 'ready' } : missing(!!build)), voice: this.#now.voice ?? (this.#voice.installed ? { state: 'ready' } : missing(process.platform === 'linux' && !!VOICE_SCRIPT)), downloadMb: { opencode: Math.round((build?.size ?? 0) / 1e6), voice: 1200 } };
  }
  #set(what: 'opencode' | 'voice', s?: SetupItem) { this.#now[what] = s; this.onStatus.emit(this.status()); }

  install(what: 'opencode' | 'voice'): Promise<void> {
    const running = this.#busy.get(what); if (running) return running; if (this.status()[what].state === 'ready') return Promise.resolve();
    const job = (what === 'opencode' ? this.#opencode() : this.#speech()).then(() => this.#set(what), (e) => { this.#set(what, { state: 'error', detail: errorMessage(e) }); throw e; }).finally(() => this.#busy.delete(what)); this.#busy.set(what, job); return job;
  }
  close() { this.#stop.abort(); if (this.#pid) { try { killGroup(this.#pid); } catch { /* already gone */ } } }

  async #opencode() {
    const b = BUILDS[`${process.platform}-${process.arch}`]; if (!b) throw new TufyError('unsupported', 'OpenCode has no download for this computer'); this.#set('opencode', { state: 'working', progress: 0 }); mkdirSync(this.#bin, { recursive: true, mode: 0o700 });
    const tmp = path.join(this.#bin, 'download'); rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp); const file = path.join(tmp, b.file);
    try {
      const r = await fetch(BASE + b.file, { signal: this.#stop.signal }); if (!r.ok || !r.body) throw new TufyError('download', `The download failed (${r.status}). Try again later`);
      const out = createWriteStream(file); const hash = createHash('sha256'); let got = 0, shown = 0; const failed = new Promise<never>((_, no) => out.once('error', no)); failed.catch(() => {});
      for await (const chunk of r.body) { hash.update(chunk); got += chunk.length; if (!out.write(chunk)) await Promise.race([new Promise((ok) => out.once('drain', ok)), failed]); if (got / b.size - shown > 0.01) { shown = got / b.size; this.#set('opencode', { state: 'working', progress: Math.min(shown, 1) }); } }
      await Promise.race([new Promise<void>((ok) => out.end(() => ok())), failed]); if (hash.digest('hex') !== b.sha256) throw new TufyError('checksum', 'The download is not the file Tufy expected, so it was deleted');
      // Windows 10 and later include tar, which also opens zip files. The full path keeps other programs named tar out.
      const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'; await this.#run(tar, ['-xf', b.file], tmp); const name = process.platform === 'win32' ? 'opencode.exe' : 'opencode'; renameSync(path.join(tmp, name), path.join(this.#bin, name));
    } finally { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  }
  async #speech() {
    if (process.platform !== 'linux' || !VOICE_SCRIPT) throw new TufyError('unsupported', 'Voice works on Linux only for now'); this.#set('voice', { state: 'working', progress: 0 }); const dir = path.join(this.#data, 'voice');
    const size = (d: string): number => { try { return readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(path.join(d, e.name)) : statSync(path.join(d, e.name), { throwIfNoEntry: false })?.size ?? 0), 0); } catch { return 0; } };
    const t = setInterval(() => this.#set('voice', { state: 'working', progress: Math.min(size(dir) / VOICE_BYTES, 0.99) }), 2000);
    try { await this.#run('bash', [VOICE_SCRIPT], this.#data, { TUFY_DATA_DIR: this.#data }); } finally { clearInterval(t); }
  }
  #run(cmd: string, args: string[], cwd: string, env: Record<string, string> = {}) {
    return new Promise<void>((ok, no) => { const c = spawn(cmd, args, { cwd, env: childEnv(env), ...GROUP, stdio: ['ignore', 'ignore', 'pipe'] }); this.#pid = c.pid; let err = ''; c.stderr.setEncoding('utf8').on('data', (d: string) => { err = (err + d).slice(-600); }); c.on('error', no); c.on('close', (code) => { this.#pid = undefined; code === 0 ? ok() : no(new TufyError('setup', `Setup stopped. ${err.trim().split(/[\r\n]/).at(-1) ?? ''}`.trim())); }); });
  }
}
