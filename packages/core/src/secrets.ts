import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { TufyError, type Redactor } from '@tufy/shared';
import type { Store } from './store.ts';

/** AES-256-GCM values in SQLite. The key comes from the OS keyring through the desktop app, or from TUFY_MASTER_KEY when headless. */
export class Secrets {
  #store: Store; #key?: Buffer; #redactor: Redactor; readonly mode: 'keyring' | 'env-key' | 'unavailable';
  constructor(store: Store, redactor: Redactor, key?: Buffer, source: 'keyring' | 'env-key' = 'env-key') {
    if (key && key.length !== 32) throw new TufyError('bad_key', 'The master key must be 32 bytes'); this.#store = store; this.#key = key; this.#redactor = redactor; this.mode = key ? source : 'unavailable';
    for (const n of this.names()) { try { redactor.add(this.get(n)); } catch { /* sealed with another key */ } }
  }
  names() { return this.#store.secretNames(); }
  has(name: string) { return this.names().includes(name); }
  set(name: string, value: string) {
    if (!this.#key) throw new TufyError('no_keyring', 'Secure storage is not available, so the key was not saved. Unlock your system keyring, or use an environment variable');
    if (!/^[\w.-]{1,64}$/.test(name)) throw new TufyError('bad_input', 'Secret names may contain letters, digits, dots, dashes and underscores');
    const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', this.#key, iv).setAAD(Buffer.from(name)); const data = Buffer.concat([c.update(value, 'utf8'), c.final()]); this.#store.putSecret(name, { iv, tag: c.getAuthTag(), data }); this.#redactor.add(value);
  }
  get(name: string): string {
    const s = this.#store.secret(name); if (!s) throw new TufyError('not_found', `No secret named ${name}`); if (!this.#key) throw new TufyError('no_keyring', 'Secure storage is locked');
    try { const d = createDecipheriv('aes-256-gcm', this.#key, s.iv).setAAD(Buffer.from(name)).setAuthTag(s.tag); return Buffer.concat([d.update(s.data), d.final()]).toString('utf8'); } catch { throw new TufyError('bad_key', `The secret ${name} was saved with a different key. Enter it again`); }
  }
  remove(name: string) { this.#store.deleteSecret(name); }
  /** Expands `secret:<name>` and `Bearer secret:<name>`. */
  resolve(v: Record<string, string>): Record<string, string> { return Object.fromEntries(Object.entries(v).map(([k, x]) => { const m = /^(Bearer )?secret:([\w.-]+)$/.exec(x); return [k, m ? (m[1] ?? '') + this.get(m[2]!) : x]; })); }
}
