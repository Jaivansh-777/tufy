import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { BrowserWindow, Menu, type UtilityProcess, app, dialog, ipcMain, nativeTheme, safeStorage, screen, session, shell, utilityProcess } from 'electron';

app.setName('tufy');
const dataDir = process.env.TUFY_DATA_DIR ?? path.join(process.env.XDG_DATA_HOME ?? path.join(homedir(), '.local/share'), 'tufy');
if (process.env.TUFY_DATA_DIR) app.setPath('userData', path.join(dataDir, 'window'));
if (!app.requestSingleInstanceLock()) app.quit();

type CoreState = { status: 'starting' } | { status: 'ready'; port: number; token: string } | { status: 'failed'; message: string };
let window: BrowserWindow | undefined; let widget: BrowserWindow | undefined; let core: UtilityProcess | undefined; let state: CoreState = { status: 'starting' }; let quitting = false; const starts: number[] = [];
const publish = (s: CoreState) => { state = s; for (const w of [window, widget]) if (w && !w.isDestroyed()) w.webContents.send('core', s); };

/** The master key is random and only ever stored sealed by the OS keyring. Without a real keyring nothing is stored at all. */
function masterKey(): { key?: string; keySource: 'keyring' | 'env-key' } {
  const hex = process.env.TUFY_MASTER_KEY; if (hex && /^[0-9a-f]{64}$/i.test(hex)) return { key: Buffer.from(hex, 'hex').toString('base64'), keySource: 'env-key' };
  if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && ['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend()))) return { keySource: 'keyring' };
  const file = path.join(dataDir, 'master.key'); mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  if (existsSync(file)) { try { return { key: safeStorage.decryptString(readFileSync(file)), keySource: 'keyring' }; } catch { return { keySource: 'keyring' }; } }
  const key = randomBytes(32).toString('base64'); writeFileSync(file, safeStorage.encryptString(key), { mode: 0o600 }); return { key, keySource: 'keyring' };
}

/** Apps started from a launcher miss the PATH from shell profiles, and with it most agent CLIs. */
function shellPath(): Promise<string> {
  if (process.platform === 'win32') return Promise.resolve(process.env.PATH ?? '');
  return new Promise((resolve) => execFile(process.env.SHELL ?? '/bin/sh', ['-lc', 'env'], { timeout: 3000 }, (_e, out) => {
    const found = /^PATH=(.*)$/m.exec(out ?? '')?.[1] ?? ''; resolve([...new Set([...found.split(':'), ...(process.env.PATH ?? '').split(':'), path.join(homedir(), '.local/bin')])].filter(Boolean).join(':'));
  }));
}

function startCore(PATH: string) {
  starts.push(Date.now()); publish({ status: 'starting' });
  const p = utilityProcess.fork(path.join(import.meta.dirname, 'core-process.js'), [], { serviceName: 'Tufy core', env: { ...process.env, PATH } as Record<string, string>, stdio: 'inherit' }); core = p;
  p.on('message', (m) => { if (m.type === 'pinned') pinned(m.ok); if (m.type === 'ready') publish({ status: 'ready', port: m.port, token: m.token }); if (m.type === 'failed') { publish({ status: 'failed', message: m.message }); starts.push(...Array(5).fill(Date.now())); p.kill(); } });
  p.on('exit', () => {
    if (quitting || core !== p) return; core = undefined;
    if (starts.filter((t) => t > Date.now() - 60_000).length >= 5) { if (state.status !== 'failed') publish({ status: 'failed', message: `The core keeps stopping. See ${path.join(dataDir, 'logs/core.log')}` }); return; }
    setTimeout(() => startCore(PATH), 500);
  });
  p.postMessage({ type: 'start', dataDir, selfPids: [process.pid], ...masterKey() });
}

const webPreferences = { preload: path.join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false };
const background = () => (nativeTheme.shouldUseDarkColors ? '#131415' : '#fbfbfa');
function load(w: BrowserWindow, hash = '') { if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void w.loadURL(process.env.ELECTRON_RENDERER_URL + (hash && `#${hash}`)); else void w.loadFile(path.join(import.meta.dirname, '../renderer/index.html'), { hash }); }

function createWindow() {
  window = new BrowserWindow({ width: 1320, height: 860, minWidth: 860, minHeight: 560, show: false, title: 'Tufy', backgroundColor: background(), webPreferences });
  window.once('ready-to-show', () => window?.show()); window.on('closed', () => { window = undefined; app.quit(); });
  // The assistant stays when this window is closed. Quit is in its right-click menu. Without a visible assistant, closing quits.
  window.on('close', (e) => { if (quitting || !widget?.isVisible()) return; e.preventDefault(); window?.hide(); });
  window.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) void shell.openExternal(url); return { action: 'deny' }; }); window.webContents.on('will-navigate', (e) => e.preventDefault());
  load(window);
}

/** The floating assistant: always there, always on top, sized by its own content. */
const WIDGET = 'Tufy assistant'; let size = { width: 116, height: 116 }; let placed = false; let kwin = process.platform === 'linux';
function createWidget() {
  widget = new BrowserWindow({ ...size, show: false, frame: false, transparent: true, hasShadow: false, maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, title: WIDGET, backgroundColor: '#00000000', webPreferences: { ...webPreferences, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } });
  widget.setAlwaysOnTop(true, 'floating'); widget.on('page-title-updated', (e) => e.preventDefault()); widget.on('closed', () => { widget = undefined; }); widget.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); widget.webContents.on('will-navigate', (e) => e.preventDefault()); load(widget, 'widget');
}
/** Grows down and to both sides, so the mascot stays put. */
function fit() {
  if (!widget) return; const area = screen.getPrimaryDisplay().workArea; const b = widget.getBounds(); const mid = placed ? b.x + b.width / 2 : area.x + area.width / 2; const top = placed ? b.y : area.y + 6;
  widget.setBounds({ x: Math.round(mid - size.width / 2), y: top, ...size }); placed = true;
}
// Wayland ignores positions and stay-on-top requests from applications, so the core asks KWin, and this is the fallback.
const pinned = (ok: boolean) => { if (!ok) { kwin = false; fit(); } };
const place = () => { if (kwin && core && state.status === 'ready') core.postMessage({ type: 'pin', pid: process.pid, title: WIDGET, ...size }); else fit(); };
ipcMain.on('widget', (e, v: { visible?: unknown; width?: unknown; height?: unknown }) => {
  if (!widget || e.sender !== widget.webContents) return; const n = (x: unknown, max: number) => Math.min(Math.max(Math.ceil(Number(x) || 0), 40), max); size = { width: n(v?.width, 420), height: n(v?.height, 640) };
  if (!v?.visible) return; if (!widget.isVisible()) { widget.showInactive(); setTimeout(place, 200); } place();
});
const talk = () => widget?.webContents.send('talk');
const showMain = () => { if (window?.isMinimized()) window.restore(); window?.show(); window?.focus(); };
ipcMain.on('main:show', showMain);
ipcMain.on('widget:menu', (e) => { if (widget && e.sender === widget.webContents) Menu.buildFromTemplate([{ label: 'Type a message', click: () => widget?.webContents.send('chat') }, { label: 'Open Tufy', click: showMain }, { type: 'separator' }, { label: 'Quit', click: () => app.quit() }]).popup({ window: widget }); });

ipcMain.handle('core:get', () => state);
ipcMain.handle('folder:pick', async () => { const r = await dialog.showOpenDialog(window!, { properties: ['openDirectory', 'createDirectory'] }); return r.filePaths[0]; });
ipcMain.handle('theme:set', (_e, t: unknown) => { nativeTheme.themeSource = t === 'light' || t === 'dark' ? t : 'system'; });
app.on('second-instance', (_e, argv) => { if (argv.includes('--talk')) return talk(); showMain(); });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', (e) => {
  if (quitting) return; quitting = true; if (!core) return; e.preventDefault(); const p = core; const done = () => app.exit(0);
  p.once('exit', done); p.postMessage({ type: 'stop' }); setTimeout(() => { p.kill(); done(); }, 10_000);
});
void app.whenReady().then(async () => {
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }])); session.defaultSession.setPermissionRequestHandler((w, p, cb, d) => cb((p as string) === 'clipboard-sanitized-write' || p === 'media' && w === widget?.webContents && !(d as { mediaTypes?: string[] }).mediaTypes?.includes('video')));
  createWindow(); window?.setMenuBarVisibility(false); createWidget(); startCore(await shellPath());
});
