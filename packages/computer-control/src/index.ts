import path from 'node:path';
import { type ComputerStatus, type JsonObject, type WindowInfo, Emitter, TufyError, PermissionDeniedError, UnsupportedOperationError } from '@tufy/shared';
import { type Tool, type ToolContext, textResult } from '@tufy/tool-registry';
import { type ComputerBackend, type Input, type OwnWindow, UnsupportedBackend, notFound } from './backend.ts';
import { LinuxBackend } from './linux/backend.ts';
export * from './backend.ts';
export { LinuxBackend };

export const createBackend = (): ComputerBackend => (process.platform === 'linux' ? new LinuxBackend() : new UnsupportedBackend());
const TERMINALS = /konsole|kitty|alacritty|foot|wezterm|ghostty|terminal|xterm|tilix|yakuake/i;

export interface ComputerDeps { recordingsDir: string; /** Processes that belong to Tufy. Agents may never drive these windows. */ selfPids(): number[] }

/**
 * Gatekeeper in front of a platform backend. Input always names a target window: the window is raised, re-checked, and only then driven.
 * Agents start without input control. The human hands it over and can take it back at any moment.
 */
export class ComputerControl {
  readonly onStatus = new Emitter<ComputerStatus>();
  #b: ComputerBackend; #d: ComputerDeps; #control: ComputerStatus['control'] = 'human'; #features?: ComputerStatus['features']; #stopRecording?: () => Promise<void>; #file?: string; #lock: Promise<unknown> = Promise.resolve();
  constructor(d: ComputerDeps, backend: ComputerBackend = createBackend()) { this.#d = d; this.#b = backend; }

  async status(): Promise<ComputerStatus> { this.#features ??= await this.#b.features(); return { platform: this.#b.platform, backend: this.#b.name, features: this.#features, control: this.#control, recording: !!this.#stopRecording }; }
  async setControl(c: ComputerStatus['control']) { this.#control = c; const s = await this.status(); this.onStatus.emit(s); return s; }
  async screenshot() { return { mimeType: 'image/png', data: (await this.#b.screenshot()).toString('base64') }; }
  async desktop() { return this.#b.desktop(); }
  isSelf(w: WindowInfo) { return (w.pid !== undefined && this.#d.selfPids().includes(w.pid)) || /tufy/i.test(w.app); }
  async window(id: string) { const w = (await this.#b.desktop()).windows.find((x) => x.id === id); if (!w) throw notFound('Window'); return w; }

  observable(c: ToolContext) { if (c.actor.type !== 'user' && this.#control === 'paused') throw new PermissionDeniedError('Computer control is paused by the user'); }
  drivable(c: ToolContext) { if (c.actor.type !== 'user' && this.#control !== 'agents') throw new PermissionDeniedError(this.#control === 'paused' ? 'Computer control is paused by the user' : 'The user is in control of the computer. Ask them to hand over control'); }
  target(w: WindowInfo) { if (this.isSelf(w)) throw new PermissionDeniedError('Tufy windows cannot be controlled by agents'); }

  /** Serialised, so two agents can never interleave input. */
  drive(windowId: string, c: ToolContext, signal: AbortSignal, make: (w: WindowInfo, screen: { width: number; height: number }) => Input) {
    const run = this.#lock.then(async () => {
      this.drivable(c); signal.throwIfAborted(); await this.#b.focus(windowId); await new Promise((r) => setTimeout(r, 150));
      const d = await this.#b.desktop(); const w = d.windows.find((x) => x.id === windowId); if (!w) throw notFound('Window'); this.target(w);
      if (!w.active) throw new TufyError('focus', `The target window did not take focus, so nothing was sent. In front: ${d.windows.find((x) => x.active)?.app ?? 'unknown'}`);
      const i = make(w, d.screen); this.drivable(c); signal.throwIfAborted(); await this.#b.input(i); return w;
    });
    this.#lock = run.catch(() => {}); return run;
  }
  findApp(name: string) { if (!this.#b.findApp) throw new UnsupportedOperationError('Opening applications', `not implemented on ${this.#b.platform}`); return this.#b.findApp(name); }
  async open(app?: { file: string; id: string }, url?: string) { if (!this.#b.open) throw new UnsupportedOperationError('Opening applications', `not implemented on ${this.#b.platform}`); await this.#b.open(app, url); }
  /** Brings a process's window to the front. New windows take a moment to appear. */
  async raise(match: (cmdline: string) => boolean) { const pid = await this.#b.findProcess?.(match); if (!pid) return; for (let i = 0; i < 10; i++) { const w = (await this.#b.desktop()).windows.findLast((x) => x.pid === pid); if (w) { if (!w.active) await this.#b.focus(w.id); return; } await new Promise((r) => setTimeout(r, 300)); } }
  async pin(w: OwnWindow) { return (await this.#b.pin?.(w)) ?? false; }
  tree(pid: number) { return this.#b.accessibilityTree(pid); }
  act(pid: number, ref: string, action: string, name: string, text?: string) { return this.#b.accessibilityAction(pid, ref, action, name, text); }

  async record(on: boolean) {
    if (on && !this.#stopRecording) { this.#file = path.join(this.#d.recordingsDir, `screen-${Date.now()}.mp4`); this.#stopRecording = await this.#b.startRecording(this.#file); }
    else if (!on && this.#stopRecording) { const stop = this.#stopRecording; this.#stopRecording = undefined; await stop(); }
    this.onStatus.emit(await this.status()); return { path: this.#file };
  }
  async dispose() { await this.#stopRecording?.(); await this.#b.dispose(); }
}

/** Desktop shortcuts act outside the approved window, so they are refused. */
function checkCombo(combo: string) {
  const k = combo.toLowerCase().split('+'); const alt = k.includes('alt');
  if (k.some((x) => x === 'super' || x === 'meta') || (alt && (k.includes('ctrl') || k.includes('control') || k.includes('tab') || k.some((x) => /^f\d+$/.test(x))))) throw new PermissionDeniedError(`${combo} is a desktop shortcut and would act outside the approved window`);
}
const S = (properties: JsonObject, required: string[] = []): JsonObject => ({ type: 'object', properties, required, additionalProperties: false });

export function computerTools(m: ComputerControl): Tool[] {
  const tool = (t: Omit<Tool, 'source'>): Tool => ({ source: 'computer', ...t });
  const need = async (f: keyof ComputerStatus['features']) => { const r = (await m.status()).features[f]; if (!r.supported) throw new UnsupportedOperationError(`computer ${f}`, r.detail ?? ''); };
  const win = { window: { type: 'string', description: 'Window id from computer_windows' } }; const num = { type: 'number' };
  const drive = (summary: string, feature: 'mouse' | 'keyboard' | 'accessibility') => async (i: JsonObject, c: ToolContext) => {
    await need(feature); m.drivable(c); const w = await m.window(String(i.window)); m.target(w); const typed = i.text ?? i.keys;
    // Typing into a terminal is running a command, so each text needs its own approval. An unnamed app might be one.
    const shell = !w.app || TERMINALS.test(w.app); return [{ capability: 'computer.input', resource: `app:${w.app}${shell ? ` ${JSON.stringify(i)}` : ''}`, risk: shell ? 'critical' as const : undefined, summary: `${summary} in ${w.app || 'an unidentified application'}`, detail: `${w.title}${typed ? `\n${typed}` : ''}` }].map((x) => { if (!x.risk) delete x.risk; return x; });
  };
  const observe = (summary: string, f: 'screenshot' | 'windows' | 'accessibility') => async (_: JsonObject, c: ToolContext) => { await need(f); m.observable(c); return [{ capability: 'computer.observe', resource: f, summary }]; };
  const point = (i: JsonObject, w: WindowInfo, s: { width: number; height: number }) => {
    const x = Number(i.x), y = Number(i.y); if (x < 0 || y < 0 || x >= w.width || y >= w.height) throw new TufyError('bad_input', `The point is outside the window (${w.width} by ${w.height})`); return { fx: (w.x + x) / s.width, fy: (w.y + y) / s.height };
  };
  const mouse = { capability: 'computer.input', risk: 'high' as const }; const see = { capability: 'computer.observe', risk: 'medium' as const }; const xy = { ...win, x: { ...num, description: 'Pixels from the left edge of the window' }, y: { ...num, description: 'Pixels from the top edge of the window' } };
  const web = (u: unknown) => { const x = URL.canParse(String(u)) ? new URL(String(u)) : undefined; if (!x || !/^https?:$/.test(x.protocol)) throw new TufyError('bad_url', 'Only http and https addresses can be opened'); return x.href; };
  const installed = async (name: unknown) => { const a = await m.findApp(String(name)); if (!a) throw notFound(`An installed application called ${JSON.stringify(name)}`); return a; };
  return [
    tool({ id: 'computer_open', name: 'Open application', description: "Opens an app, a website or a web search in the user's own desktop and browser. For web pages, chrome_open is better when the user's Chrome is connected. Otherwise pass app 'chrome' and the address, or the address of the search results, as url. With only url, the default browser is used. To read or operate a page yourself, use the browser_ tools.", permission: { capability: 'computer.open', risk: 'medium' }, inputSchema: S({ app: { type: 'string', minLength: 1 }, url: { type: 'string' } }),
      permissions: async (i, c) => { m.observable(c); if (!i.app && !i.url) throw new TufyError('bad_input', 'Give an app or a url'); const a = i.app ? await installed(i.app) : undefined; const u = i.url ? web(i.url) : undefined; return [{ capability: 'computer.open', resource: `app:${a?.name ?? 'default browser'}`, summary: `Open ${a?.name ?? 'your browser'}`, detail: u }, ...(u ? [{ capability: 'browser.navigate', resource: u, summary: `Go to ${new URL(u).hostname}` }] : [])]; },
      execute: async (i) => { const a = i.app ? await installed(i.app) : undefined; await m.open(a, i.url ? web(i.url) : undefined); const w = await m.desktop().then((d) => d.windows.find((x) => x.active), () => undefined); return textResult(`Opened ${a?.name ?? 'the default browser'}.${w && !m.isSelf(w) ? ` In front now: ${JSON.stringify({ id: w.id, title: w.title, app: w.app })}` : ''}`); } }),
    tool({ id: 'computer_screenshot', name: 'Screenshot', description: 'Captures the whole desktop.', permission: see, inputSchema: S({}), permissions: observe('Look at your screen', 'screenshot'), execute: async () => ({ content: [{ type: 'image', ...(await m.screenshot()) }] }) }),
    tool({ id: 'computer_windows', name: 'List windows', description: 'Lists open windows with ids, titles and geometry.', permission: see, inputSchema: S({}), permissions: observe('See your open windows', 'windows'), execute: async () => { const d = await m.desktop(); const l = d.windows.filter((w) => !m.isSelf(w)); return textResult(JSON.stringify(l, null, 2), l); } }),
    tool({ id: 'computer_tree', name: 'Read controls', description: "Lists a window's controls through the accessibility API. Prefer this and computer_act over clicking coordinates.", permission: see, inputSchema: S(win, ['window']), permissions: observe('Read the controls of a window', 'accessibility'),
      execute: async (i) => { const w = await m.window(String(i.window)); m.target(w); if (!w.pid) throw notFound('Window process'); return textResult((await m.tree(w.pid)).map((n) => `${'  '.repeat(Math.min(n.depth, 12))}[${n.ref}] ${n.role} ${JSON.stringify(n.name)}${n.actions.length ? ` actions: ${n.actions.join(', ')}` : ''}`).join('\n')); } }),
    tool({ id: 'computer_act', name: 'Use control', description: 'Runs an accessibility action on a control, or sets its text with the action set-text.', permission: mouse, inputSchema: S({ ...win, ref: { type: 'string', pattern: '^[0-9.]+$' }, name: { type: 'string', description: 'Name of the control, as listed' }, action: { type: 'string' }, text: { type: 'string' } }, ['window', 'ref', 'name', 'action']), permissions: drive('Use a control', 'accessibility'),
      execute: async (i, c) => { m.drivable(c); const w = await m.window(String(i.window)); m.target(w); if (!w.pid) throw notFound('Window process'); await m.act(w.pid, String(i.ref), String(i.action), String(i.name), i.text as string | undefined); return textResult('Done'); } }),
    tool({ id: 'computer_click', name: 'Click', description: 'Raises a window and clicks at a point inside it.', permission: mouse, inputSchema: S({ ...xy, button: { enum: ['left', 'right', 'middle'] }, count: { type: 'integer', minimum: 1, maximum: 3 } }, ['window', 'x', 'y']), permissions: drive('Click', 'mouse'),
      execute: async (i, c) => { await m.drive(String(i.window), c, c.signal, (w, s) => ({ kind: 'click', ...point(i, w, s), button: (i.button as 'left') ?? 'left', count: Number(i.count ?? 1) })); return textResult('Clicked'); } }),
    tool({ id: 'computer_move', name: 'Move pointer', description: 'Raises a window and moves the pointer to a point inside it.', permission: mouse, inputSchema: S(xy, ['window', 'x', 'y']), permissions: drive('Move the pointer', 'mouse'), execute: async (i, c) => { await m.drive(String(i.window), c, c.signal, (w, s) => ({ kind: 'move', ...point(i, w, s) })); return textResult('Moved'); } }),
    tool({ id: 'computer_scroll', name: 'Scroll', description: 'Scrolls at a point inside a window. Positive dy scrolls down.', permission: mouse, inputSchema: S({ ...xy, dy: { type: 'integer', minimum: -50, maximum: 50 }, dx: { type: 'integer', minimum: -50, maximum: 50 } }, ['window', 'x', 'y', 'dy']), permissions: drive('Scroll', 'mouse'), execute: async (i, c) => { await m.drive(String(i.window), c, c.signal, (w, s) => ({ kind: 'scroll', ...point(i, w, s), dy: Number(i.dy), dx: Number(i.dx ?? 0) })); return textResult('Scrolled'); } }),
    tool({ id: 'computer_type', name: 'Type', description: 'Raises a window and types text into its focused control.', permission: mouse, inputSchema: S({ ...win, text: { type: 'string', maxLength: 5000 } }, ['window', 'text']), permissions: drive('Type text', 'keyboard'), execute: async (i, c) => { await m.drive(String(i.window), c, c.signal, () => ({ kind: 'type', text: String(i.text) })); return textResult('Typed'); } }),
    tool({ id: 'computer_key', name: 'Press keys', description: 'Raises a window and presses a key or combination such as ctrl+s.', permission: mouse, inputSchema: S({ ...win, keys: { type: 'string', pattern: '^[A-Za-z0-9]+(\\+[A-Za-z0-9]+)*$' } }, ['window', 'keys']), permissions: (i, c) => { checkCombo(String(i.keys)); return drive('Press keys', 'keyboard')(i, c); }, execute: async (i, c) => { await m.drive(String(i.window), c, c.signal, () => ({ kind: 'key', combo: String(i.keys) })); return textResult('Pressed'); } }),
  ];
}
