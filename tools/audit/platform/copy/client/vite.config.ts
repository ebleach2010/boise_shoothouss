import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@dr/shared': path.resolve(__dirname, '../shared/src/index.ts') } },
  server: { port: 5107, strictPort: true },
  build: { target: 'es2020', chunkSizeWarningLimit: 1200 },
});
