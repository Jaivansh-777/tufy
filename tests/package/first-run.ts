// Opens a packaged Tufy the way a new user would: nothing installed, no account. Downloads OpenCode and asks its free model a question.
// pnpm exec tsx tests/package/first-run.ts <path to the packaged program>
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import path from 'node:path'; import { _electron } from 'playwright';
const exe = path.resolve(process.argv[2]!); const root = mkdtempSync(path.join(tmpdir(), 'tufy-first-')); const windows = process.platform === 'win32'; const env = { ...process.env, TUFY_DATA_DIR: path.join(root, 'data'), TUFY_MASTER_KEY: '07'.repeat(32) } as Record<string, string>; delete env.ELECTRON_RUN_AS_NODE;
if (!windows) { // hides every agent this computer already has
  const bin = path.join(root, 'bin'), home = path.join(root, 'home'); mkdirSync(bin); mkdirSync(home); for (const c of ['sh', 'bash', 'tar', 'gzip', 'uname', 'python3', 'git']) for (const d of ['/usr/bin', '/bin']) { try { symlinkSync(path.join(d, c), path.join(bin, c)); break; } catch { /* next */ } }
  // A login shell would bring the real PATH back, so this one refuses to run commands and only opens terminals.
  const shell = path.join(bin, 'plain-shell'); writeFileSync(shell, '#!/bin/bash\n[ $# -gt 0 ] && exit 1\nexec /bin/bash --norc --noprofile\n', { mode: 0o755 });
  Object.assign(env, { PATH: bin, HOME: home, SHELL: shell, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DATA_HOME: path.join(home, '.local/share'), XDG_CACHE_HOME: path.join(home, '.cache') });
}
const t0 = Date.now(); const say = (m: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s ${m}`);
const app = await _electron.launch({ executablePath: exe, args: windows ? [] : ['--ozone-platform=headless'], env }); let code = 0;
const find = async (end: string) => { for (let i = 0; i < 100; i++) { const w = app.windows().find((x) => x.url().endsWith(end)); if (w) return w; await new Promise((r) => setTimeout(r, 200)); } throw new Error(`no window ${end}`); };
const page = await find('index.html'); const widget = await find('#widget');
try {
  page.setDefaultTimeout(20_000); await page.getByRole('heading', { name: 'Which AI should Tufy use?' }).waitFor(); say('first-run screen'); await page.getByRole('button', { name: /^(Download and start|Start free)/ }).waitFor(); await page.waitForTimeout(500); if (process.env.TUFY_SHOTS) await page.screenshot({ path: path.join(process.env.TUFY_SHOTS, 'first-run.png') });
  await page.getByRole('button', { name: /^(Download and start|Start free)/ }).click(); await page.getByText('Ready. Click the mascot to talk or type').waitFor({ timeout: 240_000 }); say('OpenCode installed and connected');
  const open = widget.getByRole('button', { name: 'Open chat' }); if (await open.isVisible()) await open.click({ force: true }); await widget.getByRole('textbox', { name: 'Message' }).fill('What is 12 times 12? Answer with the number only.'); await widget.getByRole('button', { name: 'Send' }).click(); await widget.locator('.it', { hasText: '144' }).waitFor({ timeout: 90_000 }); say('the free model answered');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Terminals/ }).click(); await page.getByRole('button', { name: 'New terminal' }).first().click(); await page.waitForTimeout(3000); await page.keyboard.type('echo ("t" + 42)\n'.replace(windows ? '' : '("t" + 42)', windows ? '' : 't$((40+2))')); await page.locator('.xterm-rows').getByText('t42').first().waitFor(); say('terminal works');
} catch (e) { code = 1; console.error((e as Error).message, '\n', (await page.locator('body').innerText()).slice(0, 1500), '\n---\n', (await widget.locator('body').innerText()).slice(0, 800)); if (process.env.TUFY_SHOTS) await page.screenshot({ path: path.join(process.env.TUFY_SHOTS, 'failed.png') }); }
await Promise.race([app.close(), new Promise((r) => setTimeout(r, 10_000))]); try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* Windows may still hold a file */ } process.exit(code);
