import { defineConfig } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const browser = process.env.DUALSTATE_E2E_BROWSER ?? 'chromium';
if (browser !== 'chromium' && browser !== 'firefox' && browser !== 'webkit') {
  throw new Error('DUALSTATE_E2E_BROWSER must be chromium, firefox, or webkit');
}

export default defineConfig({
  testDir: './tests',
  // Each browser case starts a real Git service; leave the runner headroom for compilers.
  workers: process.env.CI ? 2 : undefined,
  timeout: 60_000,
  use: {
    actionTimeout: 15_000,
    baseURL: 'http://127.0.0.1:3100',
    browserName: browser,
    launchOptions: browser === 'chromium' ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined } : undefined,
  },
  webServer: {
    command: 'npm run start -w @dualstate/api',
    url: 'http://127.0.0.1:3100/api/health',
    env: {
      DUALSTATE_DATA: mkdtempSync(join(tmpdir(), 'dualstate-e2e-')),
      DUALSTATE_PORT: '3100',
      DUALSTATE_WEB_ROOT: '../../apps/web/dist',
      // Parallel browser contexts share loopback. Rate limits have their own integration test.
      DUALSTATE_REQUESTS_PER_MINUTE: '1200',
    },
  },
});
