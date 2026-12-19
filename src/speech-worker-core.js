import { env } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';
import { findNarrator } from './narrators.js';
import wasmModule from '../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.mjs?url&no-inline';
import wasmBinary from '../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.wasm?url&no-inline';
import { resourceDelivery, secondsLabel } from './resource-timing.js';
import { guardSpeechTokenizer, SpeechInputTooLong } from './speech-input.js';
import { speechModel as modelId } from './speech-config.js';

const productionModel = {
  revision: 'main',
  weights: 'onnx/model_quantized.onnx',
  load: (progress_callback) =>
    KokoroTTS.from_pretrained(modelId, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback,
    }),
};
const voiceBase = 'https://huggingface.co/' + modelId + '/resolve/main/voices/';
const loadedVoices = new Set();
let model;
let busy = false;

function report(message) {
  self.postMessage({ type: 'diagnostic', message });
}

function secondsSince(start) {
  return (performance.now() - start) / 1000;
}

function reportFailure(stage) {
  // Do not include source text or upstream error details in the shareable log.
  self.postMessage({ type: 'failed', stage });
}

async function cacheEntries(cacheName, files) {
  try {
    // Use a named match rather than opening a cache: the check must not create one.
    if (!globalThis.caches?.match) return null;
    return await Promise.all(
      files.map(async (url) => {
        const response = await caches.match(url, { cacheName });
        return response ? 'present' : 'not found';
      }),
    );
  } catch {
    // Storage access can be denied, even when the API is exposed.
    return null;
  }
}

async function reportModelCache(modelFiles, urls, when) {
  const label = 'Model Cache Storage (' + when + '): ';
  if (!env.useBrowserCache) {
    report(label + 'not enabled by Transformers.js');
    return;
  }
  const entries = await cacheEntries('transformers-cache', urls);
  report(
    label +
      (entries
        ? modelFiles
            .map((file, index) => file + ' ' + entries[index])
            .join('; ')
        : 'unavailable to inspect'),
  );
  return entries?.at(-1);
}

async function prepareModel(runtimeUrls, settings) {
  self.postMessage({ type: 'loading' });
  const modelFiles = [
    'config.json',
    'tokenizer.json',
    'tokenizer_config.json',
    settings.weights,
  ];
  const modelPath = env.remotePathTemplate
    .replace('{model}', modelId)
    .replace('{revision}', settings.revision);
  const urls = modelFiles.map(
    (file) => new URL(modelPath + file, env.remoteHost).href,
  );
  const cache = await reportModelCache(modelFiles, urls, 'before preparation');
  if (settings.checkpoint)
    await settings.checkpoint('model-cache-checked', 'model-loading', {
      weightCache: cache ?? 'unknown',
    });

  const reads = new Map();
  const finished = new Set();
  const start = performance.now();
  let allRead;
  try {
    const loaded = await settings.load(({ status, file }) => {
      const index = modelFiles.indexOf(file);
      if (index === -1) return;
      if (status === 'initiate') reads.set(file, performance.now());
      // Transformers calls 'download' and 'progress' for cached responses too.
      if (status !== 'done') return;

      const readStart = reads.get(file) ?? start;
      report(
        file +
          ': read in ' +
          secondsLabel(secondsSince(readStart)) +
          '; ' +
          resourceDelivery(urls[index], readStart),
      );
      finished.add(file);
      if (file === settings.weights) settings.weightsRead?.();
      if (finished.size === modelFiles.length && allRead === undefined) {
        allRead = performance.now();
        self.postMessage({ type: 'finishing-model' });
      }
    });
    loaded.tokenizer = guardSpeechTokenizer(loaded.tokenizer, (inputTokens) =>
      self.postMessage({ type: 'input-accepted', inputTokens }),
    );
    settings.instrumentModel?.(loaded);
    model = loaded;
  } catch (error) {
    // Report the observed phase, not an assumed reason for the failure.
    settings.onPreparationError?.(error);
  }

  const prepared = performance.now();
  if (allRead !== undefined) {
    report(
      'Required model asset reads finished after ' +
        secondsLabel((allRead - start) / 1000),
    );
  } else {
    for (const [file, readStart] of reads) {
      if (finished.has(file)) continue;
      const url = urls[modelFiles.indexOf(file)];
      report(
        file + ': read not completed; ' + resourceDelivery(url, readStart),
      );
    }
  }
  report('ONNX runtime module: ' + resourceDelivery(runtimeUrls.mjs, start));
  report('ONNX runtime WASM: ' + resourceDelivery(runtimeUrls.wasm, start));

  if (model) {
    report(
      'Model preparation total: ' + secondsLabel((prepared - start) / 1000),
    );
    if (allRead !== undefined) {
      report(
        'Remaining initialisation after asset reads: ' +
          secondsLabel((prepared - allRead) / 1000),
      );
    }
  }
  await reportModelCache(modelFiles, urls, 'after preparation');

  if (!model) {
    const stage =
      allRead === undefined ? 'model-assets' : 'model-initialisation';
    reportFailure(settings.preparationFailure?.(stage) ?? stage);
    return;
  }
  self.postMessage({ type: 'model-ready', ...settings.provider });
}

async function reportVoiceCache(url, when, narrator) {
  const entries = await cacheEntries('kokoro-voices', [url]);
  report(
    `Narrator Cache Storage (${when}, ${narrator.label}): ${entries?.[0] ?? 'unavailable to inspect'}`,
  );
}

async function generate(
  { data: { text, voice, type } },
  runtimeUrls,
  settings,
) {
  if (busy) return;
  const prepareOnly = settings.checkpoint && type === 'prepare-only';
  const narrator = prepareOnly ? null : findNarrator(voice);
  if (!prepareOnly && !narrator) {
    reportFailure('invalid-narrator');
    return;
  }
  busy = true;

  try {
    if (!model) {
      if (settings.checkpoint && !prepareOnly) {
        reportFailure('model-not-prepared');
        return;
      }
      await prepareModel(runtimeUrls, settings);
      if (!model) return;
    } else {
      self.postMessage({ type: 'model-reused', ...settings.provider });
    }
    if (prepareOnly) return;

    const reusedVoice = loadedVoices.has(voice);
    const url = voiceBase + narrator.id + '.bin';
    if (reusedVoice) {
      report(`Reusing narrator data in the live worker: ${narrator.label}`);
    } else {
      await reportVoiceCache(url, 'before first use', narrator);
    }

    self.postMessage({ type: 'generating' });
    const start = performance.now();
    let result;
    try {
      if (settings.checkpoint)
        await settings.checkpoint(
          'narrator-cache-checked',
          'input-and-narrator-preparation',
        );
      const audio = await model.generate(text, { voice });
      if (settings.checkpoint)
        await settings.checkpoint('synthesis-returned', 'wav-encoding');
      const wav = audio.toWav();
      result = {
        type: 'complete',
        wav,
        seconds: audio.audio.length / audio.sampling_rate,
        elapsed: secondsSince(start),
      };
      loadedVoices.add(voice);
    } catch (error) {
      if (error instanceof SpeechInputTooLong) {
        self.postMessage({
          type: 'input-rejected',
          inputTokens: error.inputTokens,
        });
        return;
      }
      // Kokoro exposes voice retrieval, text processing and inference as one call.
    }

    if (!reusedVoice) {
      report('Narrator asset: ' + resourceDelivery(url, start));
      await reportVoiceCache(url, 'after first use', narrator);
    }

    if (result) {
      self.postMessage(result, [result.wav]);
    } else {
      reportFailure(reusedVoice ? 'generation' : 'first-voice-generation');
    }
  } finally {
    busy = false;
  }
}

function supportsSimd() {
  try {
    // The same small SIMD validation module used by the locked ONNX Runtime.
    return (
      globalThis.WebAssembly?.validate(
        new Uint8Array([
          0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 30, 1,
          28, 0, 65, 0, 253, 15, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
          0, 0, 0, 253, 186, 1, 26, 11,
        ]),
      ) ?? false
    );
  } catch {
    return false;
  }
}

function startWorker(settings) {
  const runtimeUrls = {
    mjs: new URL(wasmModule, self.location.href).href,
    wasm: new URL(wasmBinary, self.location.href).href,
  };
  // GitHub Pages does not supply the isolation headers required for WASM threads.
  env.allowLocalModels = false;
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.wasmPaths = runtimeUrls;

  if (settings.dispose) {
    self.addEventListener('message', async ({ data }) => {
      if (data?.type !== 'dispose') return;
      try {
        await settings.dispose();
      } catch {
        // The page terminates the worker even when explicit release fails.
      } finally {
        self.postMessage({ type: 'disposed' });
      }
    });
  }
  self.addEventListener('message', (event) =>
    (settings.dispose && event.data?.type === 'dispose') ||
    (settings.checkpoint && event.data?.type === 'checkpoint-ack')
      ? undefined
      : generate(event, runtimeUrls, settings).catch(() =>
          reportFailure('worker-request'),
        ),
  );
  self.addEventListener('messageerror', () => reportFailure('request-message'));
  self.postMessage({
    type: 'worker-ready',
    wasm: typeof globalThis.WebAssembly?.validate === 'function',
    simd: supportsSimd(),
    webgpu: Boolean(self.navigator?.gpu),
  });
}

export function startSpeechWorker(settings = productionModel) {
  try {
    startWorker(
      settings.checkpoint ? { ...productionModel, ...settings } : settings,
    );
  } catch {
    reportFailure('worker-initialisation');
  }
}
