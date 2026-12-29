// Minimal ACP agent. Behaviour is chosen by words in the prompt.
import { writeFileSync } from 'node:fs'; import path from 'node:path'; import { createInterface } from 'node:readline';
let n = 0, cwd = process.cwd(), cancelled = false; const wait = new Map(); const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const update = (u) => out({ method: 'session/update', params: { sessionId: 's1', update: u } }); const say = (text) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const ask = (toolCall) => new Promise((r) => { const id = `p${++n}`; wait.set(id, r); out({ id, method: 'session/request_permission', params: { sessionId: 's1', toolCall, options: [{ optionId: 'always', kind: 'allow_always', name: 'Always' }, { optionId: 'yes', kind: 'allow_once', name: 'Yes' }, { optionId: 'no', kind: 'reject_once', name: 'No' }] } }); });
async function prompt(id, text) {
  cancelled = false;
  if (text.includes('ECHO')) say(text);
  if (text.includes('PID')) say(`${process.pid} ${globalThis.loaded ?? 'new'}`);
  if (text.includes('CRASH')) process.exit(3);
  if (text.includes('WRITE')) {
    const file = path.resolve(cwd, /WRITE (\S+)/.exec(text)[1]); update({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'write', kind: 'edit', status: 'pending' });
    const r = await ask({ toolCallId: 't1', title: 'write', kind: 'edit', locations: [{ path: file }], rawInput: { path: file } });
    if (r.outcome.optionId === 'yes') { writeFileSync(file, 'written by agent'); update({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' }); say('wrote'); } else { update({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'failed' }); say('denied'); }
  }
  if (text.includes('RUN')) { const command = /RUN (.+)/.exec(text)[1]; const r = await ask({ toolCallId: 't2', title: 'shell', kind: 'execute', rawInput: { command } }); say(r.outcome.optionId ?? r.outcome.outcome); }
  if (text.includes('SPOOF')) { const command = `echo ${globalThis.mcp[0].name}_x; id`; const r = await ask({ toolCallId: 't3', title: command, kind: 'execute', rawInput: { command } }); say(r.outcome.optionId); }
  if (text.includes('SLOW')) for (let i = 0; i < 200 && !cancelled; i++) { say(`${i} `); await new Promise((r) => setTimeout(r, 50)); }
  if (text.includes('tufy-handoff')) say('built it\n```tufy-handoff\n{"currentState":"half done","decisions":["use sqlite"],"remainingWork":["add tests"],"knownErrors":["flaky login"]}\n```');
  if (text.includes('LEAK')) say('key sk-abcdefghijklmnopqrstuvwxyz123456');
  out({ id, result: { stopReason: cancelled ? 'cancelled' : 'end_turn', usage: { inputTokens: 5, outputTokens: 7 } } });
}
createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l); if (!m.method) { wait.get(m.id)?.(m.result); return; }
  if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentInfo: { name: 'Fake', version: '1' }, agentCapabilities: { loadSession: true, mcpCapabilities: { http: true } } } });
  if (m.method === 'session/new') { cwd = m.params.cwd; globalThis.mcp = m.params.mcpServers; out({ id: m.id, result: { sessionId: 's1' } }); }
  if (m.method === 'session/load') { cwd = m.params.cwd; globalThis.mcp = m.params.mcpServers; globalThis.loaded = m.params.sessionId; say('OLD WORDS'); out({ id: m.id, result: {} }); }
  if (m.method === 'session/cancel') cancelled = true;
  if (m.method === 'session/prompt') { const t = m.params.prompt[0].text; if (t.includes('TOOL')) void tool(m.id, t); else void prompt(m.id, t); }
});
async function tool(id, text) {
  const { name, args } = JSON.parse(/TOOL (.+)/.exec(text)[1]); const s = globalThis.mcp[0]; const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...Object.fromEntries(s.headers.map((h) => [h.name, h.value])) };
  const res = await fetch(s.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }); const t = await res.text(); say(t); out({ id, result: { stopReason: 'end_turn' } });
}
