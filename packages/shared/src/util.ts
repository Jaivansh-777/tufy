import { randomUUID } from 'node:crypto';

export const newId = (prefix: string) => `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 16)}`;

export class TufyError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.code = code; this.name = 'TufyError'; }
}
export class UnsupportedOperationError extends TufyError {
  constructor(what: string, why: string) { super('unsupported', `${what} is not supported: ${why}`); }
}
export class PermissionDeniedError extends TufyError {
  constructor(message: string) { super('permission_denied', message); }
}

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function withTimeout<T>(p: Promise<T>, ms: number, what: string, onTimeout?: () => void): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_, reject) => {
      timer = setTimeout(() => { onTimeout?.(); reject(new TufyError('timeout', `${what} timed out after ${Math.round(ms / 1000)}s`)); }, ms);
    })]);
  } finally { clearTimeout(timer); }
}

/** Minimal typed emitter. A throwing listener never breaks the emitter or its siblings. */
export class Emitter<T> {
  #listeners = new Set<(e: T) => void>();
  on(fn: (e: T) => void): () => void { this.#listeners.add(fn); return () => this.#listeners.delete(fn); }
  emit(e: T) { for (const fn of [...this.#listeners]) { try { fn(e); } catch (err) { console.error('listener failed', errorMessage(err)); } } }
}

// ---------------------------------------------------------------- redaction

const SECRET_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/g, /\bAIza[0-9A-Za-z_-]{30,}/g, /\bgh[pousr]_[A-Za-z0-9]{30,}/g, /\bgithub_pat_[A-Za-z0-9_]{40,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, /\bAKIA[0-9A-Z]{16}\b/g, /\bgsk_[A-Za-z0-9]{30,}/g, /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];
const KEYED = /((?:api[_-]?key|token|secret|password|passwd|authorization)["']?\s*[:=]\s*["']?(?:bearer\s+)?)([^\s"',;&]{8,})/gi;

export class Redactor {
  #known = new Set<string>();
  /** Registers an exact value that must never appear in logs or persisted output. */
  add(value: string | undefined) { if (value && value.length >= 6) this.#known.add(value); }
  text(s: string): string {
    for (const v of this.#known) if (s.includes(v)) s = s.replaceAll(v, '[redacted]');
    for (const re of SECRET_PATTERNS) s = s.replace(re, '[redacted]');
    return s.replace(KEYED, '$1[redacted]');
  }
  /** Redacts every string inside a JSON-like value. */
  deep<T>(v: T): T {
    if (typeof v === 'string') return this.text(v) as T;
    if (Array.isArray(v)) return v.map((x) => this.deep(x)) as T;
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, this.deep(x)])) as T;
    return v;
  }
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export class Logger {
  #write: (line: string) => void; #redactor: Redactor; #scope: string;
  constructor(redactor: Redactor, write: (line: string) => void, scope = 'core') { this.#redactor = redactor; this.#write = write; this.#scope = scope; }
  child(scope: string) { return new Logger(this.#redactor, this.#write, scope); }
  log(level: LogLevel, msg: string, data: JsonLike = {}) {
    this.#write(this.#redactor.text(JSON.stringify({ at: new Date().toISOString(), level, scope: this.#scope, msg, ...data })));
  }
  info(msg: string, data?: JsonLike) { this.log('info', msg, data); }
  warn(msg: string, data?: JsonLike) { this.log('warn', msg, data); }
  error(msg: string, data?: JsonLike) { this.log('error', msg, data); }
}
type JsonLike = Record<string, unknown>;

/** Environment for child processes: drops credentials the child was not explicitly given and host-session markers. */
export function childEnv(extra: Record<string, string> = {}, opts: { keepCredentials?: boolean } = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (/^(TUFY_|ELECTRON_|CLAUDECODE$|CLAUDE_CODE_|CLAUDE_AGENT_)/.test(k) || k === 'NODE_OPTIONS') continue;
    if (!opts.keepCredentials && /(API_?KEY|TOKEN|SECRET|PASSWORD|CREDENTIALS)/i.test(k)) continue;
    out[k] = v;
  }
  return { ...out, ...extra };
}
