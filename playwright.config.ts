import { defineConfig } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default defineConfig({
  testDir: './tests',
  use: {
    baseURL: 'http://127.0.0.1:3100',
    browserName: 'chromium',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined },
  },
  webServer: {
    command: 'npm run start -w @dualstate/api',
    url: 'http://127.0.0.1:3100/api/health',
    env: { DUALSTATE_DATA: mkdtempSync(join(tmpdir(), 'dualstate-e2e-')), DUALSTATE_PORT: '3100',
      DUALSTATE_WEB_ROOT: '../../apps/web/dist' },
  },
});
