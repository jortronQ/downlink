import {
  AutoTokenizer,
  env,
  StyleTextToSpeech2Model,
} from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';
import { startSpeechWorker } from '../src/speech-worker-core.js';
import { inferenceConfigurations } from './inference.js';

const params = new URL(self.location.href).searchParams;
const config = inferenceConfigurations[params.get('configuration')];
const mode = params.get('mode');
const strict = mode === 'strict';
const trace = mode === 'trace';
let gpuReported = false;

function diagnostic(message) {
  self.postMessage({ type: 'diagnostic', message });
}

startSpeechWorker({
  revision: config.requestedRevision,
  weights: config.weightFile,
  provider: {
    source: strict
      ? 'WebGPU session with ORT CPU node placement disabled'
      : 'WebGPU requested; ORT may place unsupported nodes on CPU',
  },
  async load(progress_callback) {
    const adapter = await self.navigator.gpu?.requestAdapter();
    if (!adapter || adapter.info?.isFallbackAdapter) {
      throw new Error('No non-fallback WebGPU adapter');
    }
    if (config.precision === 'fp16' && !adapter.features.has('shader-f16')) {
      throw new Error('WebGPU adapter does not support shader-f16');
    }
    env.backends.onnx.webgpu.adapter = adapter;
    const adapterInfo = {
      vendor: adapter.info?.vendor,
      architecture: adapter.info?.architecture,
      shaderF16: adapter.features.has('shader-f16'),
      timestampQuery: adapter.features.has('timestamp-query'),
      maxBufferSize: adapter.limits.maxBufferSize,
      maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
    };
    diagnostic('WebGPU adapter: ' + JSON.stringify(adapterInfo));

    if (trace) {
      env.backends.onnx.webgpu.profiling = {
        mode: 'default',
        ondata({ kernelType, programName }) {
          if (gpuReported) return;
          gpuReported = true;
          self.postMessage({ type: 'gpu-kernel', kernelType, programName });
        },
      };
    }

    // Kokoro's convenience loader does not forward revision or session options.
    const options = { revision: config.requestedRevision, progress_callback };
    const [model, tokenizer] = await Promise.all([
      StyleTextToSpeech2Model.from_pretrained(config.model, {
        ...options,
        dtype: config.precision,
        device: 'webgpu',
        session_options: {
          executionProviders: ['webgpu'],
          ...(strict && {
            extra: { session: { disable_cpu_ep_fallback: '1' } },
          }),
        },
      }),
      AutoTokenizer.from_pretrained(config.model, options),
    ]);
    return new KokoroTTS(model, tokenizer);
  },
  onPreparationError(error) {
    // Only preparation errors are exported here; there is no input text in scope.
    diagnostic('WebGPU preparation error: ' + String(error?.message ?? error));
  },
});
