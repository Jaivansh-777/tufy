import { chmodSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { errorMessage } from '@tufy/shared';
import { startServer } from './server.ts';

/** Headless core. Clients read the port and token from `server.json`, which only this user can open. */
const dataDir = process.env.TUFY_DATA_DIR ?? path.join(process.env.XDG_DATA_HOME ?? path.join(homedir(), '.local/share'), 'tufy');
const hex = process.env.TUFY_MASTER_KEY;
if (hex && !/^[0-9a-f]{64}$/i.test(hex)) { console.error('TUFY_MASTER_KEY must be 64 hexadecimal characters'); process.exit(1); }
process.on('unhandledRejection', (e) => console.error('unhandled', errorMessage(e)));
const s = await startServer({ dataDir, port: Number(process.env.TUFY_PORT ?? 0), masterKey: hex ? Buffer.from(hex, 'hex') : undefined });
const file = path.join(dataDir, 'server.json'); writeFileSync(file, JSON.stringify({ port: s.port, token: s.token }), { mode: 0o600 }); chmodSync(file, 0o600);
console.log(`Tufy core on 127.0.0.1:${s.port}, credentials in ${file}`);
let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { if (stopping) process.exit(1); stopping = true; void s.close().finally(() => { rmSync(file, { force: true }); process.exit(0); }); });
