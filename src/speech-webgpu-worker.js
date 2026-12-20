import {
  AutoTokenizer,
  env,
  StyleTextToSpeech2Model,
} from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';
import { startSpeechWorker } from './speech-worker-core.js';
import {
  fp32Revision,
  fp32Weights,
  speechModel,
  supportedAccelerationAdapter,
} from './speech-config.js';

let sessionModel;
let gpuDevice;
let deviceFailure;

startSpeechWorker({
  revision: fp32Revision,
  weights: fp32Weights,
  async load(progress_callback) {
    deviceFailure = 'gpu-initialisation';
    const adapter = await self.navigator.gpu?.requestAdapter();
    if (!supportedAccelerationAdapter(adapter)) {
      deviceFailure = 'gpu-unsupported';
      throw new Error('Unsupported acceleration adapter');
    }
    deviceFailure = undefined;
    // Locked JSEP consumes the supplied adapter and creates the actual device.
    env.backends.onnx.webgpu.adapter = new Proxy(adapter, {
      get(target, key) {
        if (key === 'requestDevice') {
          return async (descriptor) => {
            deviceFailure = 'gpu-initialisation';
            gpuDevice = await target.requestDevice(descriptor);
            deviceFailure = undefined;
            gpuDevice.lost.then(() =>
              self.postMessage({ type: 'failed', stage: 'device-lost' }),
            );
            return gpuDevice;
          };
        }
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const cachedOnly = new URL(self.location.href).searchParams.has('cached');
    // The locked loader rejects local_files_only with local lookup disabled,
    // before it even checks Cache Storage. A miss may try the same origin
    // but must never download the remote model without consent.
    if (cachedOnly) env.allowLocalModels = true;
    const options = {
      revision: fp32Revision,
      local_files_only: cachedOnly,
      progress_callback,
    };
    const [model, tokenizer] = await Promise.all([
      StyleTextToSpeech2Model.from_pretrained(speechModel, {
        ...options,
        dtype: 'fp32',
        device: 'webgpu',
        session_options: { executionProviders: ['webgpu'] },
      }).then((loaded) => (sessionModel = loaded)),
      AutoTokenizer.from_pretrained(speechModel, options),
    ]);
    return new KokoroTTS(model, tokenizer);
  },
  preparationFailure(stage) {
    return deviceFailure ?? stage;
  },
  async dispose() {
    try {
      await sessionModel?.dispose();
    } finally {
      gpuDevice?.destroy();
    }
  },
});
