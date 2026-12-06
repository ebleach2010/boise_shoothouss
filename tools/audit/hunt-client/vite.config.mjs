import { defineConfig } from '/home/user/boise_shoothouss/node_modules/vite/dist/node/index.js';
import react from '/home/user/boise_shoothouss/node_modules/@vitejs/plugin-react/dist/index.js';
export default defineConfig({
  root: '/home/user/boise_shoothouss/client',
  cacheDir: '/tmp/claude-0/s/403591834359/scratchpad/audit/hunt-client/vite-cache',
  plugins: [react()],
  resolve: { alias: { '@dr/shared': '/home/user/boise_shoothouss/shared/src/index.ts' } },
  server: { port: 5142, strictPort: true },
  build: { target: 'es2020' },
});
