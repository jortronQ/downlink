import { defineConfig } from 'vite';

export default defineConfig({
  base: '/downlink/',
  build: { target: 'safari16.4' },
  worker: { format: 'es' },
});
