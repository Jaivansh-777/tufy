import { contextBridge, ipcRenderer } from 'electron';

const bridge = {
  getCore: () => ipcRenderer.invoke('core:get'),
  onCore: (fn: (s: unknown) => void) => { ipcRenderer.on('core', (_e, s) => fn(s)); },
  pickFolder: (): Promise<string | undefined> => ipcRenderer.invoke('folder:pick'),
  widget: (v: { visible: boolean; width: number; height: number }) => ipcRenderer.send('widget', v),
  onTalk: (fn: () => void) => { const f = () => fn(); ipcRenderer.on('talk', f); return () => { ipcRenderer.off('talk', f); }; },
  onChat: (fn: () => void) => { const f = () => fn(); ipcRenderer.on('chat', f); return () => { ipcRenderer.off('chat', f); }; },
  widgetMenu: () => ipcRenderer.send('widget:menu'),
  showMain: () => ipcRenderer.send('main:show'),
  setTheme: (t: 'system' | 'light' | 'dark') => ipcRenderer.invoke('theme:set', t),
};
export type Bridge = typeof bridge;
contextBridge.exposeInMainWorld('tufy', bridge);
