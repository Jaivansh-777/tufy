import { defineConfig } from 'vitest/config';
const project = (name: string, include: string[], timeout: number) => ({ test: { name, include, testTimeout: timeout, hookTimeout: timeout } });
export default defineConfig({ test: { globalSetup: './tests/fixtures/setup.ts', projects: [project('unit', ['tests/unit/**/*.test.ts'], 10_000), project('integration', ['tests/integration/**/*.test.ts'], 30_000), project('live', ['tests/live/**/*.test.ts'], 120_000), project('e2e', ['tests/e2e/**/*.test.ts'], 90_000)] } });
