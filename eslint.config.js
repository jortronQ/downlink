import js from '@eslint/js';
import globals from 'globals';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig([
  globalIgnores(['dist/', 'dist-benchmark/', 'coverage/']),
  js.configs.recommended,
  { files: ['src/main.js'], languageOptions: { globals: globals.browser } },
  {
    files: ['src/*.test.js', 'benchmark/*.test.js'],
    languageOptions: { globals: globals.node },
  },
  {
    files: [
      'vite.config.js',
      'scripts/*.js',
      'benchmark-results/package-manager/*.mjs',
    ],
    languageOptions: { globals: globals.node },
  },
  {
    files: [
      'benchmark/main.js',
      'benchmark/runner.js',
      'benchmark/capabilities.js',
      'benchmark/recovery.js',
    ],
    languageOptions: { globals: globals.browser },
  },
  {
    files: [
      'src/speech-worker-core.js',
      'src/speech-webgpu-worker.js',
      'benchmark/inference-worker.js',
      'benchmark/probe-worker.js',
    ],
    languageOptions: { globals: globals.worker },
  },
]);
