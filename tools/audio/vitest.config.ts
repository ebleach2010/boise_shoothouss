// Unit tests of the audio library (tools/audio/audio.test.ts). They live here, next to the render tool, because the
// audio library owns this folder; the project's own vitest.config.ts only looks in client/test, server/test and
// shared/test. Run them with
//   npx vitest run --config tools/audio/vitest.config.ts
// or add 'tools/audio/**/*.test.ts' to the include list of the root config and they run with `npm test`.
import { defineConfig } from 'vitest/config';
import path from 'node:path';
const root = path.resolve(__dirname, '../..');
export default defineConfig({
  root,
  resolve: { alias: { '@dr/shared': path.resolve(root, 'shared/src/index.ts') } },
  test: { include: ['tools/audio/**/*.test.ts'], testTimeout: 20000 },
});
