import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { findExecutable } from '@tufy/agent-runtime';
import { execCommand } from '@tufy/terminal-runtime/exec';
import { type AccessibleNode, type CapabilityReport, type ComputerFeature, type WindowInfo, TufyError, UnsupportedOperationError, childEnv, withTimeout } from '@tufy/shared';
import type { ComputerBackend, Desktop, Input, OwnWindow } from '../backend.ts';

const HELPER = ['linux/helper.py', 'helper.py', '../helper.py'].map((p) => path.join(import.meta.dirname, p)).find(existsSync) ?? path.join(import.meta.dirname, 'helper.py');

class Helper {
  #child?: ChildProcessWithoutNullStreams; #id = 0; #pending = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
  call<T>(op: string, args: object = {}): Promise<T> {
    const child = this.#child ?? this.#start(); const id = ++this.#id;
    return withTimeout(new Promise<T>((resolve, reject) => { this.#pending.set(id, { resolve, reject }); child.stdin.write(JSON.stringify({ id, op, ...args }) + '\n'); }), 15_000, `Computer control (${op})`, () => this.stop());
  }
  #start() {
    const child = spawn('python3', ['-I', HELPER], { env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'] }); this.#child = child; let err = '';
    child.stdin.on('error', () => {}); child.stderr.on('data', (d) => { err = (err + d).slice(-1000); });
    createInterface({ input: child.stdout }).on('line', (l) => { let m: any; try { m = JSON.parse(l); } catch { return; } const p = this.#pending.get(m.id); this.#pending.delete(m.id); if (m.error) p?.reject(new TufyError('computer', m.error)); else p?.resolve(m.ok); });
    const gone = (why: string) => { if (this.#child === child) this.#child = undefined; for (const p of this.#pending.values()) p.reject(new TufyError('computer', why)); this.#pending.clear(); };
    child.on('error', (e) => gone(`python3 could not start: ${e.message}`)); child.on('exit', () => gone(`The input helper stopped. ${err.trim().split('\n').at(-1) ?? ''}`));
    return child;
  }
  stop() { this.#child?.kill('SIGKILL'); this.#child = undefined; }
}

export class LinuxBackend implements ComputerBackend {
  readonly platform = 'linux'; readonly name: string; #wayland: boolean; #helper = new Helper(); #display?: string;
  constructor(env: NodeJS.ProcessEnv = process.env) {
    this.#wayland = !!env.WAYLAND_DISPLAY && env.XDG_SESSION_TYPE !== 'x11'; this.#display = env.DISPLAY; this.name = this.#wayland ? `Wayland, ${env.XDG_CURRENT_DESKTOP ?? 'unknown desktop'}` : 'X11';
  }
  async #x(args: string[]) {
    const r = await execCommand('xdotool', args, { env: childEnv(this.#display ? { DISPLAY: this.#display } : {}), timeoutMs: 10_000 }); if (r.exitCode !== 0) throw new TufyError('computer', r.stderr.trim() || 'xdotool failed'); return r.stdout.trim();
  }
  #shooter() {
    const all: [string, (f: string) => string[]][] = this.#wayland ? [['spectacle', (f) => ['-b', '-n', '-f', '-o', f]], ['grim', (f) => [f]], ['gnome-screenshot', (f) => ['-f', f]]]
      : [['maim', (f) => [f]], ['import', (f) => ['-window', 'root', f]], ['ffmpeg', (f) => ['-loglevel', 'error', '-f', 'x11grab', '-i', this.#display ?? ':0', '-frames:v', '1', f]], ['spectacle', (f) => ['-b', '-n', '-f', '-o', f]]];
    return all.find(([c]) => findExecutable(c));
  }

  async features(): Promise<Record<ComputerFeature, CapabilityReport>> {
    const yes = (detail?: string) => ({ supported: true, detail }); const no = (detail: string) => ({ supported: false, detail }); const shot = this.#shooter();
    let p: Record<'windows' | 'ax' | 'input', string | null>;
    try { p = await this.#helper.call('probe'); } catch (e) { const m = (e as Error).message; p = { windows: m, ax: m, input: m }; }
    const screenshot = shot ? yes(`Through ${shot[0]}`) : no('Install spectacle, grim, maim or ffmpeg'); const accessibility = p.ax ? no(p.ax) : yes('Through AT-SPI. Applications must expose it');
    if (!this.#wayland) {
      const x = findExecutable('xdotool') ? yes('Through xdotool') : no('Install xdotool');
      return { screenshot, mouse: x, keyboard: x, windows: x, accessibility, recording: findExecutable('ffmpeg') ? yes('Through ffmpeg') : no('Install ffmpeg') };
    }
    // Without window information Tufy cannot check where input lands, so input stays off.
    const input = p.input ? no(p.input) : p.windows ? no(`Needs window information: ${p.windows}`) : yes('Through uinput, US keyboard layout');
    return { screenshot, mouse: input, keyboard: input, windows: p.windows ? no(`Needs KDE Plasma: ${p.windows}`) : yes('Through KWin'), accessibility, recording: no('Wayland desktops only share the screen after a portal prompt, which is not implemented') };
  }

  async screenshot() {
    const s = this.#shooter(); if (!s) throw new UnsupportedOperationError('Screenshot', 'no screenshot program is installed');
    const dir = await mkdtemp(path.join(tmpdir(), 'tufy-')); const file = path.join(dir, 'shot.png');
    try { const r = await execCommand(s[0], s[1](file), { env: childEnv(), timeoutMs: 12_000 }); if (!existsSync(file)) throw new TufyError('computer', `${s[0]} did not produce a screenshot. ${r.stderr.slice(-200)}`); return await readFile(file); }
    finally { await rm(dir, { recursive: true, force: true }); }
  }
  async desktop(): Promise<Desktop> {
    if (this.#wayland) return this.#helper.call('windows');
    const [width, height] = (await this.#x(['getdisplaygeometry'])).split(' ').map(Number); const active = await this.#x(['getactivewindow']).catch(() => '');
    const ids = (await this.#x(['search', '--onlyvisible', '--name', '.*']).catch(() => '')).split('\n').filter(Boolean).slice(0, 100); const windows: WindowInfo[] = [];
    for (const id of ids) try {
      await this.#x(['get_desktop_for_window', id]); // Fails for helper windows the window manager does not manage.
      const g = Object.fromEntries((await this.#x(['getwindowgeometry', '--shell', id])).split('\n').map((l) => l.split('='))); const pid = Number(await this.#x(['getwindowpid', id]).catch(() => 0)) || undefined;
      const title = await this.#x(['getwindowname', id]); if (!title || +g.WIDTH! < 2) continue; windows.push({ id, title, app: (await this.#x(['getwindowclassname', id]).catch(() => '')) || (pid ? (await readFile(`/proc/${pid}/comm`, 'utf8').catch(() => '')).trim() : ''), pid, active: id === active, x: +g.X, y: +g.Y, width: +g.WIDTH!, height: +g.HEIGHT! });
    } catch { /* closed while listing */ }
    return { windows, screen: { width: width!, height: height! } };
  }
  async focus(id: string) { if (this.#wayland) await this.#helper.call('focus', { window: id }); else await this.#x(['windowactivate', '--sync', id]); }

  async input(i: Input) {
    if (this.#wayland) {
      if (i.kind === 'type') return this.#helper.call<void>('type', { text: i.text });
      if (i.kind === 'key') return this.#helper.call<void>('key', { combo: i.combo });
      await this.#helper.call('move', { fx: i.fx, fy: i.fy });
      if (i.kind === 'click') await this.#helper.call('click', { button: i.button, count: i.count }); if (i.kind === 'scroll') await this.#helper.call('scroll', { dy: i.dy, dx: i.dx });
      return;
    }
    if (i.kind === 'type') { await this.#x(['type', '--clearmodifiers', '--delay', '8', '--', i.text]); return; }
    if (i.kind === 'key') { await this.#x(['key', '--clearmodifiers', '--', i.combo.split('+').map((k) => ({ enter: 'Return', esc: 'Escape', escape: 'Escape', tab: 'Tab', backspace: 'BackSpace', delete: 'Delete', up: 'Up', down: 'Down', left: 'Left', right: 'Right', home: 'Home', end: 'End', pageup: 'Prior', pagedown: 'Next', meta: 'super' })[k.toLowerCase()] ?? k).join('+')]); return; }
    const [w, h] = (await this.#x(['getdisplaygeometry'])).split(' ').map(Number); await this.#x(['mousemove', String(Math.round(i.fx * w!)), String(Math.round(i.fy * h!))]);
    if (i.kind === 'click') await this.#x(['click', '--repeat', String(i.count), { left: '1', middle: '2', right: '3' }[i.button]]);
    if (i.kind === 'scroll') for (const [n, neg, pos] of [[i.dy, '4', '5'], [i.dx, '6', '7']] as const) if (n) await this.#x(['click', '--repeat', String(Math.abs(n)), n < 0 ? neg : pos]);
  }
  async findApp(name: string) {
    const want = name.trim().toLowerCase(); const found = new Map<string, { name: string; file: string; id: string }>();
    for (const base of [process.env.XDG_DATA_HOME ?? path.join(homedir(), '.local/share'), ...(process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':')]) {
      const dir = path.join(base, 'applications');
      for (const f of await readdir(dir).catch(() => [])) {
        const id = f.replace(/\.desktop$/, ''); if (id === f || found.has(id)) continue; const t = (await readFile(path.join(dir, f), 'utf8').catch(() => '')).split(/^\[Desktop Action /m)[0]!;
        const label = /^Name=(.+)$/m.exec(t)?.[1]; if (label && /^Type=Application/m.test(t) && !/^(NoDisplay|Hidden)=true/m.test(t)) found.set(id, { name: label.trim(), file: path.join(dir, f), id });
      }
    }
    const all = [...found.values()].sort((a, b) => a.name.length - b.name.length); const by = (f: (a: { name: string; id: string }) => boolean) => all.find(f);
    return by((a) => a.name.toLowerCase() === want || a.id.toLowerCase() === want) ?? by((a) => a.name.toLowerCase().includes(want)) ?? by((a) => a.id.toLowerCase().includes(want));
  }
  async open(app?: { file: string; id: string }, url?: string) {
    const [cmd, args] = app ? ['gio', ['launch', app.file, ...(url ? [url] : [])]] as const : ['xdg-open', [url!]] as const; if (!findExecutable(cmd)) throw new UnsupportedOperationError('Opening applications', `install ${cmd}`);
    const child = spawn(cmd, args, { env: childEnv(), stdio: 'ignore', detached: true }); await new Promise<void>((ok, no) => { child.once('error', no); child.once('spawn', ok); }); child.unref(); if (!app) { await new Promise((r) => setTimeout(r, 1500)); return; }
    // An application that is already open may stay behind other windows, so it is raised once it shows up.
    const mine = (w: WindowInfo) => w.app !== '' && [app.id, app.id.split('.').at(-1)!].some((x) => x.toLowerCase() === w.app.toLowerCase() || w.app.toLowerCase().startsWith(x.toLowerCase()));
    for (let i = 0; i < 16; i++) { await new Promise((r) => setTimeout(r, 500)); const w = (await this.desktop().catch(() => undefined))?.windows.findLast(mine); if (w) { if (!w.active) await this.focus(w.id); return; } }
  }
  async findProcess(match: (c: string) => boolean) { for (const p of await readdir('/proc')) if (/^\d+$/.test(p) && match(await readFile(`/proc/${p}/cmdline`, 'utf8').catch(() => ''))) return Number(p); return undefined; }
  async pin(w: OwnWindow) { if (!this.#wayland) return false; return (await this.#helper.call<{ ok: boolean }>('pin', w)).ok; }
  accessibilityTree(pid: number) { return this.#helper.call<AccessibleNode[]>('tree', { pid }); }
  async accessibilityAction(pid: number, ref: string, action: string, expect: string, text?: string) { await this.#helper.call('act', { pid, ref, action, expect, text }); }

  async startRecording(file: string) {
    const f = (await this.features()).recording; if (!f.supported) throw new UnsupportedOperationError('Screen recording', f.detail ?? '');
    const child = spawn('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'x11grab', '-framerate', '15', '-i', this.#display ?? ':0', '-pix_fmt', 'yuv420p', file], { env: childEnv(), stdio: ['pipe', 'ignore', 'ignore'] });
    return async () => { const gone = new Promise((r) => child.once('exit', r)); child.stdin.write('q'); const t = setTimeout(() => child.kill('SIGKILL'), 4000); await gone; clearTimeout(t); };
  }
  async dispose() { this.#helper.stop(); }
}
