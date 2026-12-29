import { chmodSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AgentEvent, AuditEntry, TaskEventRecord } from '@tufy/shared';

/** SQLite persistence. Documents are JSON by kind and id; events and audit rows are append-only. */
export class Store {
  #db: DatabaseSync;
  constructor(file: string) {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); this.#db = new DatabaseSync(file); if (file !== ':memory:') chmodSync(file, 0o600);
    this.#db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS docs(kind TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(kind,id));
      CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, at INTEGER NOT NULL, json TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS events_task ON events(task_id, seq);
      CREATE TABLE IF NOT EXISTS audit(seq INTEGER PRIMARY KEY AUTOINCREMENT, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS secrets(name TEXT PRIMARY KEY, iv BLOB NOT NULL, tag BLOB NOT NULL, data BLOB NOT NULL);
      PRAGMA user_version=1;`);
  }
  put(kind: string, id: string, v: unknown) { this.#db.prepare('INSERT INTO docs VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET json=excluded.json').run(kind, id, JSON.stringify(v)); }
  get<T>(kind: string, id: string): T | undefined { const r = this.#db.prepare('SELECT json FROM docs WHERE kind=? AND id=?').get(kind, id); return r && (JSON.parse(String(r.json)) as T); }
  all<T>(kind: string): T[] { return this.#db.prepare('SELECT json FROM docs WHERE kind=? ORDER BY rowid').all(kind).map((r) => JSON.parse(String(r.json)) as T); }
  delete(kind: string, id: string) { this.#db.prepare('DELETE FROM docs WHERE kind=? AND id=?').run(kind, id); }

  appendEvent(taskId: string, event: AgentEvent): TaskEventRecord { const at = Date.now(); const r = this.#db.prepare('INSERT INTO events(task_id,at,json) VALUES(?,?,?)').run(taskId, at, JSON.stringify(event)); return { seq: Number(r.lastInsertRowid), taskId, at, event }; }
  events(taskIds: string[], limit: number): TaskEventRecord[] {
    if (!taskIds.length) return [];
    return this.#db.prepare(`SELECT * FROM (SELECT * FROM events WHERE task_id IN (${taskIds.map(() => '?').join(',')}) ORDER BY seq DESC LIMIT ?) ORDER BY seq`).all(...taskIds, limit).map((r) => ({ seq: Number(r.seq), taskId: String(r.task_id), at: Number(r.at), event: JSON.parse(String(r.json)) }));
  }
  deleteEvents(taskId: string) { this.#db.prepare('DELETE FROM events WHERE task_id=?').run(taskId); }
  appendAudit(e: Omit<AuditEntry, 'seq'>): AuditEntry { const r = this.#db.prepare('INSERT INTO audit(json) VALUES(?)').run(JSON.stringify(e)); return { ...e, seq: Number(r.lastInsertRowid) }; }
  audit(limit: number): AuditEntry[] { return this.#db.prepare('SELECT * FROM audit ORDER BY seq DESC LIMIT ?').all(limit).map((r) => ({ ...JSON.parse(String(r.json)), seq: Number(r.seq) })); }

  putSecret(name: string, s: { iv: Buffer; tag: Buffer; data: Buffer }) { this.#db.prepare('INSERT INTO secrets VALUES(?,?,?,?) ON CONFLICT(name) DO UPDATE SET iv=excluded.iv, tag=excluded.tag, data=excluded.data').run(name, s.iv, s.tag, s.data); }
  secret(name: string) { return this.#db.prepare('SELECT iv,tag,data FROM secrets WHERE name=?').get(name) as { iv: Uint8Array; tag: Uint8Array; data: Uint8Array } | undefined; }
  secretNames() { return this.#db.prepare('SELECT name FROM secrets ORDER BY name').all().map((r) => String(r.name)); }
  deleteSecret(name: string) { this.#db.prepare('DELETE FROM secrets WHERE name=?').run(name); }
  close() { this.#db.close(); }
}
