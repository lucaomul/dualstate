export default {
  resolve: { alias: [{ find: /^vitest$/, replacement: '/opt/dualstate-vitest/node_modules/vitest/dist/index.js' }] },
  test: { pool: 'forks', maxWorkers: 1, watch: false, includeTaskLocation: true, allowOnly: false },
};
