import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const api = process.env.API_URL ?? 'http://localhost:3001';
const proxied = ['/health', '/score', '/events', '/cases', '/rules', '/settings', '/stats', '/simulate'];

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  build: {
    outDir: fileURLToPath(new URL('../../dist/web', import.meta.url)),
    emptyOutDir: true,
  },
  server: { proxy: Object.fromEntries(proxied.map((p) => [p, api])) },
});
