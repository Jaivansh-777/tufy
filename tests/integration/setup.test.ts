import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'; import path from 'node:path'; import { afterEach, expect, it, vi } from 'vitest'; import { boot, type Harness, tmp } from '../fixtures/harness.ts';
let h: Harness | undefined; const PATH = process.env.PATH; afterEach(async () => { vi.unstubAllGlobals(); process.env.PATH = PATH; await h?.close(); h = undefined; });
it('throws away a download that is not the expected file', async () => {
  process.env.PATH = tmp(); h = await boot(); const s = await h.call('setup.status'); expect(s.opencode.state).toBe('missing'); vi.stubGlobal('fetch', async () => new Response('not opencode'));
  await expect(h.call('setup.install', { what: 'opencode' })).rejects.toThrow(/not the file Tufy expected/); expect((await h.call('setup.status')).opencode).toMatchObject({ state: 'error' });
});
it.skipIf(process.platform === 'win32')('connects a first agent, keeps the key out of its settings and makes it the assistant', async () => {
  const bin = tmp('bin'); mkdirSync(bin, { recursive: true }); const home = tmp('home'); vi.stubEnv('HOME', home); const fake = path.join(bin, 'opencode'); writeFileSync(fake, `#!${process.execPath}\nif (process.argv.includes('--version')) { console.log('9.9'); process.exit(0); } import(${JSON.stringify(path.resolve('tests/fixtures/fake-acp.mjs'))});\n`); chmodSync(fake, 0o755); process.env.PATH = `${bin}:${PATH}`;
  h = await boot(); expect((await h.call('setup.status')).opencode.state).toBe('ready'); const a = await h.call('setup.connect', { preset: 'opencode', provider: 'anthropic', key: 'sk-test-0123456789' }); expect(a.state).toBe('idle'); expect(a.config.cwd).toBe(path.join(home, 'Tufy')); expect(JSON.stringify(a)).not.toContain('0123456789'); expect(a.config.env).toMatchObject({ ANTHROPIC_API_KEY: 'secret:opencode.anthropic' }); expect((await h.call('settings.get')).chatAgent).toBe(a.config.id); vi.unstubAllEnvs();
});
