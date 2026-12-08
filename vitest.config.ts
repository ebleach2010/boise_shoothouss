import { defineConfig } from 'vitest/config';
import path from 'node:path';
export default defineConfig({
  resolve: { alias: { '@dr/shared': path.resolve(__dirname, 'shared/src/index.ts') } },
  test: { include: ['server/test/**/*.test.ts', 'shared/test/**/*.test.ts', 'client/test/**/*.test.ts'], testTimeout: 20000 },
});
