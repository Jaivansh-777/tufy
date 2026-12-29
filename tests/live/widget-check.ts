// The floating assistant under a real window manager: tests/live/desktop.sh widget-check.ts. Needs `pnpm build` first.
import { spawn } from 'node:child_process'; import { mkdtempSync, rmSync } from 'node:fs'; import { createRequire } from 'node:module'; import { tmpdir } from 'node:os'; import path from 'node:path'; import { _electron } from 'playwright'; import { LinuxBackend } from '../../packages/computer-control/src/index.ts';
if (process.env.TUFY_VIRTUAL !== '1') throw new Error('Run this through tests/live/desktop.sh');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms)); const desktop = path.resolve(import.meta.dirname, '../../apps/desktop'); const exe = createRequire(path.join(desktop, 'package.json'))('electron') as string; const data = mkdtempSync(path.join(tmpdir(), 'tufy-widget-'));
const env = { ...process.env, TUFY_DATA_DIR: data, TUFY_MASTER_KEY: '07'.repeat(32) } as Record<string, string>; const args = ['--ozone-platform=wayland', '--use-fake-device-for-media-stream', desktop]; const app = await _electron.launch({ executablePath: exe, args, env });
try {
  const find = () => app.windows().find((w) => w.url().endsWith('#widget')); for (let i = 0; i < 60 && !find(); i++) await wait(200); const w = find()!; const b = new LinuxBackend();
  const box = async () => { await wait(900); const x = (await b.desktop()).windows.find((v) => v.title === 'Tufy assistant'); if (!x) throw new Error('widget window not found'); return x; }; await wait(2500);
  let orb = await box(); for (let i = 0; i < 8 && orb.y !== 6; i++) orb = await box(); /* a busy computer places it later */ await w.getByRole('button', { name: 'Open chat' }).click({ force: true }); const chat = await box(); const mid = (x: typeof orb) => x.x + x.width / 2; const show = (x: typeof orb) => `${x.width}x${x.height} centre ${mid(x)} top ${x.y}`; console.log('orb ', show(orb)); console.log('chat', show(chat));
  if (chat.width < 330 || Math.abs(mid(orb) - mid(chat)) > 1 || orb.y !== chat.y) throw new Error('the assistant did not grow from its top centre');
  spawn(exe, [...args, '--talk'], { env, stdio: 'ignore' }); await w.getByRole('button', { name: 'Stop listening' }).or(w.getByRole('alert')).first().waitFor({ timeout: 8000 }); console.log('--talk reached the assistant');
} finally { await app.close(); rmSync(data, { recursive: true, force: true }); }
process.exit(0); // the window helper would keep it open
