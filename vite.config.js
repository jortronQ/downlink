import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => {
  const config = {
    base: '/downlink/',
    build: { target: 'safari16.4' },
    worker: { format: 'es' },
  };
  if (mode !== 'benchmark') return config;

  const lock = JSON.parse(
    readFileSync(new URL('./package-lock.json', import.meta.url), 'utf8'),
  );
  config.build.outDir = 'dist-benchmark';
  config.build.rollupOptions = { input: 'benchmark.html' };
  config.define = {
    'globalThis.__DOWNLINK_BENCHMARK_BUILD__': JSON.stringify({
      version: lock.version,
      dependencies: Object.fromEntries(
        [
          'kokoro-js',
          '@huggingface/transformers',
          'onnxruntime-web',
          'phonemizer',
        ].map((name) => [name, lock.packages['node_modules/' + name].version]),
      ),
    }),
  };

  // Optional, owner-supplied trusted TLS for secure-context checks over the LAN.
  const { DOWNLINK_BENCHMARK_TLS_KEY: key, DOWNLINK_BENCHMARK_TLS_CERT: cert } =
    process.env;
  if (key && cert) {
    config.preview = {
      https: { key: readFileSync(key), cert: readFileSync(cert) },
    };
  }
  return config;
});
