import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { defineConfig } from 'vite';

function installedVersion(entry) {
  // These packages expose dist entry points, not their package.json.
  return JSON.parse(
    readFileSync(resolve(dirname(entry), '../package.json'), 'utf8'),
  ).version;
}

export default defineConfig(({ mode }) => {
  const config = {
    base: '/downlink/',
    build: { target: 'safari16.4' },
    worker: { format: 'es' },
  };
  if (mode !== 'benchmark') return config;

  const require = createRequire(import.meta.url);
  const { version } = require('./package.json');
  const kokoroEntry = require.resolve('kokoro-js');
  const transformersEntry = require.resolve('@huggingface/transformers');
  const fromKokoro = createRequire(kokoroEntry);
  const fromTransformers = createRequire(transformersEntry);
  config.build.outDir = 'dist-benchmark';
  config.build.rollupOptions = { input: 'benchmark.html' };
  config.define = {
    'globalThis.__DOWNLINK_BENCHMARK_BUILD__': JSON.stringify({
      version,
      dependencies: {
        'kokoro-js': installedVersion(kokoroEntry),
        '@huggingface/transformers': installedVersion(transformersEntry),
        'onnxruntime-web': installedVersion(
          fromTransformers.resolve('onnxruntime-web'),
        ),
        phonemizer: installedVersion(fromKokoro.resolve('phonemizer')),
      },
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
