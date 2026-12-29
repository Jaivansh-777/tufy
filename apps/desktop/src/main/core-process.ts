import { errorMessage } from '@tufy/shared';
import { type RunningServer, startServer } from '@tufy/core';

/** Entry of the core utility process. It runs apart from the window, so neither can take the other down. */
let server: RunningServer | undefined;
process.on('unhandledRejection', (e) => { server?.core.log.error('unhandled rejection', { error: errorMessage(e) }); });
process.on('uncaughtException', (e) => { server?.core.log.error('uncaught exception', { error: errorMessage(e), stack: (e as Error).stack }); if (!server) process.exit(1); });
process.parentPort.on('message', async ({ data }) => {
  if (data.type === 'start') {
    try {
      server = await startServer({ dataDir: data.dataDir, masterKey: data.key ? Buffer.from(data.key, 'base64') : undefined, keySource: data.keySource, selfPids: data.selfPids, headless: process.env.TUFY_HEADLESS_BROWSER === '1' || undefined });
      process.parentPort.postMessage({ type: 'ready', port: server.port, token: server.token });
    } catch (e) { process.parentPort.postMessage({ type: 'failed', message: errorMessage(e) }); }
  }
  if (data.type === 'pin') { const ok = await server?.core.computer.pin(data).catch((e) => { server?.core.log.warn('widget not pinned', { error: errorMessage(e) }); return false; }); process.parentPort.postMessage({ type: 'pinned', ok: !!ok }); }
  if (data.type === 'stop') { await server?.close().catch(() => {}); process.exit(0); }
});
