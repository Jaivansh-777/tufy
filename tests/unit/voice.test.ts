import { describe, expect, it } from 'vitest'; import { Turn, sentences, speakable, plainStep } from '../../apps/desktop/src/renderer/voice.ts';
describe('turn taking', () => {
  const run = (t: Turn, rms: number, ms: number, echo = false) => { const out: string[] = []; for (let i = 0; i < ms / 32; i++) { const e = t.push(rms, echo); if (e) out.push(e); } return out; };
  it('hears speech over a quiet room and ends after a pause', () => { const t = new Turn(); expect(run(t, 0.002, 1000)).toEqual([]); expect(run(t, 0.08, 800)).toEqual(['start']); expect(run(t, 0.002, 400)).toEqual([]); expect(run(t, 0.08, 300)).toEqual([]); expect(run(t, 0.002, 800)).toEqual(['end']); });
  it('ignores clicks, steady noise and its own voice, but can be interrupted', () => { const t = new Turn(); run(t, 0.002, 500); expect(run(t, 0.2, 64)).toEqual([]); run(t, 0.002, 500); expect(run(t, 0.02, 1000, true)).toEqual([]); run(t, 0.002, 1000); expect(run(t, 0.12, 500, true)).toEqual(['start']); });
});
describe('spoken text', () => {
  it('speaks only finished sentences while text is arriving', () => { expect(sentences('Opening Chrome. Now I', false)).toEqual({ ready: ['Opening Chrome.'], used: 15 }); expect(sentences('Opening Chrome.', false).ready).toEqual([]); expect(sentences('It costs 3.5 rupees. ', false).ready).toEqual(['It costs 3.5 rupees.']); expect(sentences('No full stop', true).ready).toEqual(['No full stop']); });
  it('leaves out markup and links', () => { expect(speakable('**Done.** See [the page](https://x.y/z) or https://a.b/c')).toBe('Done. See the page or the link'); });
});
it('describes steps in plain words', () => { const t = [{ id: 'chrome_open', name: 'Open in Chrome' }]; expect(plainStep('MCP Tool chrome_open', t)).toBe('Open in Chrome'); expect(plainStep('tufy_1f_chrome_open', t)).toBe('Open in Chrome'); expect(plainStep('/a/b/output.txt', t)).toBe('Reading output.txt'); expect(plainStep('grep -n x /a/b', t)).toBe('grep -n x /a/b'); });
