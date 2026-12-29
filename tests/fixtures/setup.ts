import { mkdtempSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import path from 'node:path';

export default function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), 'tufy-test-')); process.env.TUFY_TEST_TMP = dir;
  return () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
