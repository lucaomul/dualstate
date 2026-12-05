import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts', 'src/worker.ts', 'src/backup-cli.ts', 'src/writer-cli.ts', 'src/candidate-cli.ts'],
  format: ['esm'],
  platform: 'node',
  removeNodeProtocol: false,
  clean: true,
});
