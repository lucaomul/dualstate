import { env } from 'node:process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(env.DUALSTATE_WEB_PORT ?? 3000), strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:' + (env.DUALSTATE_PORT ?? '3001') },
  },
});
