import js from '@eslint/js';
import globals from 'globals';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig([
  globalIgnores(['dist/', 'coverage/']),
  js.configs.recommended,
  { files: ['src/main.js'], languageOptions: { globals: globals.browser } },
  { files: ['src/*.test.js'], languageOptions: { globals: globals.node } },
  {
    files: ['src/speech-worker.js'],
    languageOptions: { globals: globals.worker },
  },
]);
