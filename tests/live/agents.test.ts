// Uses the agents installed and signed in on this machine. Spends a small amount of real quota.
import { existsSync, readFileSync } from 'node:fs'; import path from 'node:path'; import { describe, expect, it } from 'vitest';
import { findExecutable } from '../../packages/agent-runtime/src/index.ts'; import { acpFactories } from '../../packages/agent-adapters/src/index.ts'; import type { AgentConfig, Approval } from '../../packages/shared/src/index.ts'; import { Harness, boot, tmp } from '../fixtures/harness.ts';
const oc = acpFactories.find((f) => f.preset === 'opencode')!.defaults; const agy = acpFactories.find((f) => f.preset === 'antigravity')!.defaults;
const agents: [string, Omit<AgentConfig, 'id' | 'cwd'>][] = [
  ['claude', { name: 'Claude', kind: 'claude-code', command: 'claude', model: 'haiku', exposeTools: true }],
  ['opencode', { name: 'OpenCode', kind: 'acp', ...oc, model: process.env.TUFY_LIVE_OPENCODE_MODEL ?? 'opencode/deepseek-v4.1-flash-free' }],
  ['agy', { name: 'Antigravity', kind: 'acp', ...agy }],
];
const done = (h: Harness, id: string) => h.until(async () => (await h.call('tasks.list')).find((t) => t.id === id && ['succeeded', 'failed', 'cancelled'].includes(t.status)), 90_000);
async function connect(h: Harness, a: (typeof agents)[number], cwd: string) { const s = await h.call('agents.save', { ...a[1], cwd }); return (await h.call('agents.connect', { id: s.config.id })).config.id; }
/** Answers every prompt while the callback runs, and returns what was asked. */
async function approving<T>(h: Harness, f: () => Promise<T>) { const seen: Approval[] = []; let on = true; const loop = (async () => { while (on) { for (const a of await h.call('approvals.list')) { seen.push(a); await h.call('approvals.answer', { id: a.id, answer: 'allow-once' }).catch(() => {}); } await new Promise((r) => setTimeout(r, 50)); } })(); const v = await f(); on = false; await loop; return { v, seen }; }

describe.concurrent.each(agents)('%s', (bin, cfg) => {
  it.skipIf(!findExecutable(bin))('writes a file through Tufy approval, uses Tufy tools, and can be interrupted', async () => {
    const h = await boot(); try {
      const cwd = tmp(bin); const id = await connect(h, [bin, cfg], cwd);
      const { v: t, seen } = await approving(h, async () => { const t = await h.call('tasks.create', { agentId: id, prompt: 'Create a file named hello.txt containing exactly the word live. Then reply done.' }); return done(h, t.id); });
      expect(t).toMatchObject({ status: 'succeeded' }); expect(readFileSync(path.join(cwd, 'hello.txt'), 'utf8').trim()).toBe('live'); if (bin === 'agy') expect((await h.call('tasks.events', { taskId: t.id })).some((e) => e.event.type === 'notice' && e.event.text.includes('without Tufy being asked'))).toBe(true); else expect(seen.length).toBeGreaterThan(0); expect(t.filesChanged?.map((f) => path.basename(f.path))).toEqual(['hello.txt']);
      const { v: u, seen: s2 } = await approving(h, async () => { const t = await h.call('tasks.create', { agentId: id, prompt: 'Call the MCP tool terminal_run from the tufy server with the command: echo tool-$((6*7)). Use only that tool. Reply with its output.' }); return done(h, t.id); });
      expect(u.result).toContain('tool-42'); expect(s2.some((a) => a.request.capability === 'terminal.exec')).toBe(true);
      const long = await h.call('tasks.create', { agentId: id, access: 'read', prompt: 'Without using tools, write the numbers from 1 to 2000, one per line.' }); await h.until(() => h.events.some((e) => e.type === 'task.event' && e.record.taskId === long.id && e.record.event.type !== 'notice'), 60_000); await h.call('tasks.cancel', { id: long.id }); await h.task(long.id, 'cancelled');
    } finally { await h.close(); }
  });
  // agy does not ask before writing, so there is nothing to deny.
  it.skipIf(!findExecutable(bin) || bin === 'agy')('respects a denial', async () => {
    const h = await boot(); try { const cwd = tmp(bin); const id = await connect(h, [bin, cfg], cwd); await h.call('rules.add', { effect: 'deny', actor: '*', capability: 'agent.*', resource: '*', scope: 'session' }); await h.call('rules.add', { effect: 'deny', actor: '*', capability: 'fs.write', resource: '*', scope: 'session' }); await h.call('rules.add', { effect: 'deny', actor: '*', capability: 'terminal.exec', resource: '*', scope: 'session' }); const t = await h.call('tasks.create', { agentId: id, prompt: 'Create a file named no.txt containing x. If it is refused, stop and reply refused.' }); await done(h, t.id); expect(existsSync(path.join(cwd, 'no.txt'))).toBe(false); expect((await h.call('audit.list')).some((a) => a.decision === 'denied')).toBe(true); } finally { await h.close(); }
  });
});
it.skipIf(!findExecutable('claude') || !findExecutable('opencode'))('hands work from Claude Code to OpenCode', async () => {
  const h = await boot(); try {
    const cwd = tmp('hand'); const a = await connect(h, agents[0]!, cwd), b = await connect(h, agents[1]!, cwd); await h.call('queue.pause', { paused: true }); const one = await h.call('tasks.create', { agentId: a, prompt: 'Create add.js that exports a CommonJS function add(a, b). Record as a decision that the project codename is BLUEFIN.' }); const two = await h.call('tasks.create', { agentId: b, access: 'read', dependsOn: [one.id], prompt: 'From the handoff, reply with the project codename and the name of the file that was created.' });
    const { v } = await approving(h, async () => { await h.call('queue.pause', { paused: false }); return done(h, two.id); }); expect(v.result).toContain('BLUEFIN'); expect(v.result).toContain('add.js'); expect((await h.call('handoffs.list'))[0]).toMatchObject({ reported: true, fromAgent: 'Claude' });
  } finally { await h.close(); }
});
