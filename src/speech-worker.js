import { env } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';
import wasmModule from '../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.mjs?url&no-inline';
import wasmBinary from '../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.wasm?url&no-inline';

const modelId = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const modelFile = 'onnx/model_quantized.onnx';

// GitHub Pages does not supply the isolation headers required for WASM threads.
env.allowLocalModels = false;
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.wasmPaths = {
  mjs: new URL(wasmModule, self.location.href).href,
  wasm: new URL(wasmBinary, self.location.href).href,
};

let model;
let busy = false;

function reportDownload({ status, file, loaded, total }) {
  // The tokenizer and config are fetched in parallel. Track only the model weights.
  if (file !== modelFile) return;

  if (status === 'download') {
    self.postMessage({ type: 'download' });
  } else if (
    status === 'progress' &&
    Number.isFinite(total) &&
    loaded >= 0 &&
    loaded < total
  ) {
    // With no Content-Length, Transformers reports the bytes received as the total.
    self.postMessage({ type: 'download', loaded, total });
  } else if (status === 'done') {
    self.postMessage({ type: 'initialising' });
  }
}

self.addEventListener('message', async ({ data: { text, voice } }) => {
  if (busy) return;
  busy = true;
  let stage = 'model';

  try {
    if (!model) {
      self.postMessage({ type: 'loading' });
      model = await KokoroTTS.from_pretrained(modelId, {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: reportDownload,
      });
      self.postMessage({ type: 'model-ready' });
    } else {
      self.postMessage({ type: 'model-reused' });
    }

    stage = 'generation';
    self.postMessage({ type: 'generating' });
    const start = performance.now();
    const audio = await model.generate(text, { voice });
    const wav = audio.toWav();
    self.postMessage(
      {
        type: 'complete',
        wav,
        seconds: audio.audio.length / audio.sampling_rate,
        elapsed: (performance.now() - start) / 1000,
      },
      [wav],
    );
  } catch (error) {
    // Do not include source text or upstream error details in the shareable log.
    self.postMessage({ type: 'failed', stage, name: error?.name ?? 'Error' });
  } finally {
    busy = false;
  }
});
