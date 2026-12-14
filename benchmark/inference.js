import { fp32Revision, speechModel } from '../src/speech-config.js';

export const modelId = speechModel;
export const candidateRevision = fp32Revision;

export const inferenceConfigurations = {
  'q8-wasm': {
    label: 'q8 WASM · production control',
    backend: 'wasm',
    precision: 'q8',
    threads: 1,
    speed: 1,
    model: modelId,
    requestedRevision: 'main',
    weightFile: 'onnx/model_quantized.onnx',
    publishedWeightBytes: 92361116,
  },
  'fp32-webgpu': {
    label: 'fp32 WebGPU · CPU partitioning allowed',
    backend: 'webgpu',
    precision: 'fp32',
    threads: 1,
    speed: 1,
    model: modelId,
    requestedRevision: candidateRevision,
    weightFile: 'onnx/model.onnx',
    publishedWeightBytes: 325532232,
  },
  'fp16-webgpu': {
    label: 'fp16 WebGPU · failed desktop audio screen',
    backend: 'webgpu',
    precision: 'fp16',
    threads: 1,
    speed: 1,
    model: modelId,
    requestedRevision: candidateRevision,
    weightFile: 'onnx/model_fp16.onnx',
    publishedWeightBytes: 163234740,
  },
};

export const experimentModes = {
  timing: 'Comparison timing (no GPU trace)',
  trace: 'GPU kernel evidence (diagnostic only)',
  strict: 'Reject CPU node placement (diagnostic only)',
};
