import path from 'node:path'; import { afterAll, beforeAll, expect, it, vi } from 'vitest'; import { REST_AFTER } from '../../packages/agent-adapters/src/index.ts'; import { boot, type Harness, tmp } from '../fixtures/harness.ts';
let h: Harness; const before = { ...REST_AFTER }; beforeAll(async () => { h = await boot(); }); afterAll(async () => { Object.assign(REST_AFTER, before); await h?.close(); });
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
it('stops an idle agent and brings it back with its session, without repeating old output', async () => {
  Object.assign(REST_AFTER, { used: 150, unused: 60_000 }); const a = await h.call('agents.save', { name: 'R', kind: 'acp', cwd: tmp(), command: process.execPath, args: [path.resolve('tests/fixtures/fake-acp.mjs')] }); await h.call('agents.connect', { id: a.config.id });
  const ask = async (text: string) => { const t = await h.call('chat.send', { text }); await h.until(async () => (await h.call('tasks.list')).find((x) => x.id === t.id)!.status === 'succeeded'); return (await h.call('tasks.list')).find((x) => x.id === t.id)!.result!; };
  const [pid, state] = (await ask('PID')).split(' '); expect(state).toBe('new'); await vi.waitUntil(() => !alive(Number(pid)), 5000); expect((await h.call('agents.list'))[0]!.state).toBe('idle');
  await h.call('chat.prepare'); const second = await ask('PID'); expect(second).toMatch(/^\d+ s1$/); expect(second.split(' ')[0]).not.toBe(pid); expect(second).not.toContain('OLD');
  await vi.waitUntil(() => !alive(Number(second.split(' ')[0])), 5000); const id = (await h.call('chat.send', { text: 'SLOW' })).id; await h.call('tasks.cancel', { id }); await h.until(async () => (await h.call('tasks.list')).find((x) => x.id === id)!.status === 'cancelled'); expect(await ask('PID')).toMatch(/ s1$/);
});
