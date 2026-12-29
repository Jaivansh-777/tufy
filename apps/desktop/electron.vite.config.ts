import { copyFileSync, cpSync } from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

const root = import.meta.dirname;
const helper = { name: 'copy-linux-helper', closeBundle() { copyFileSync(path.join(root, '../../packages/computer-control/src/linux/helper.py'), path.join(root, 'out/main/helper.py')); copyFileSync(path.join(root, '../../packages/voice/src/voice.py'), path.join(root, 'out/main/voice.py')); copyFileSync(path.join(root, '../../scripts/voice-setup.sh'), path.join(root, 'out/main/voice-setup.sh')); cpSync(path.join(root, '../../packages/chrome-bridge/extension'), path.join(root, 'out/main/chrome-extension'), { recursive: true }); } };
const bundled = ['@tufy/core', '@tufy/shared'];
export default defineConfig({
  main: { plugins: [helper], build: { externalizeDeps: { exclude: bundled }, rollupOptions: { input: { index: path.join(root, 'src/main/index.ts'), 'core-process': path.join(root, 'src/main/core-process.ts') } } } },
  // A sandboxed preload has to be CommonJS.
  preload: { build: { externalizeDeps: { exclude: bundled }, rollupOptions: { input: path.join(root, 'src/preload/index.ts'), output: { format: 'cjs', entryFileNames: 'index.cjs' } } } },
  renderer: { root: path.join(root, 'src/renderer'), plugins: [react()], build: { rollupOptions: { input: path.join(root, 'src/renderer/index.html') } } },
});
