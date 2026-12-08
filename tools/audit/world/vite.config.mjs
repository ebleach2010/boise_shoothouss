// Scratch Vite config: serves the repo's client sources unmodified, but keeps Vite's cache and temp files out of the repo.
import { createRequire } from 'node:module';
const req = createRequire('/home/user/boise_shoothouss/client/package.json');
const react = req('@vitejs/plugin-react');
export default {
  root: '/home/user/boise_shoothouss/client',
  cacheDir: '/tmp/claude-0/s/403591834359/scratchpad/audit/world/vite-cache',
  plugins: [(react.default ?? react)()],
  resolve: { alias: { '@dr/shared': '/home/user/boise_shoothouss/shared/src/index.ts' } },
  server: { port: 5106, strictPort: true },
};
