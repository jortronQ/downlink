import { afterEach, describe, expect, it, vi } from 'vitest';

const { start, loadModel, loadTokenizer, adapter } = vi.hoisted(() => ({
  start: vi.fn(),
  loadModel: vi.fn(),
  loadTokenizer: vi.fn(),
  adapter: vi.fn(),
}));
vi.mock('../src/speech-worker-core.js', () => ({ startSpeechWorker: start }));
vi.mock('@huggingface/transformers', () => ({
  AutoTokenizer: { from_pretrained: loadTokenizer },
  StyleTextToSpeech2Model: { from_pretrained: loadModel },
  env: { backends: { onnx: { webgpu: {} } } },
}));
vi.mock('kokoro-js', () => ({ KokoroTTS: class {} }));

async function loadConfiguration(precision, mode, gpuAdapter) {
  vi.stubGlobal('self', {
    location: {
      href: `https://example.org/inference-worker.js?configuration=${precision}-webgpu&mode=${mode}`,
    },
    navigator: {
      gpu: { requestAdapter: adapter.mockResolvedValue(gpuAdapter) },
    },
    postMessage: vi.fn(),
  });
  await import('./inference-worker.js');
  return start.mock.lastCall[0].load(vi.fn());
}

afterEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe('benchmark WebGPU startup', () => {
  it('fails before fetching weights if there is no suitable GPU adapter', async () => {
    await expect(loadConfiguration('fp32', 'timing', null)).rejects.toThrow(
      'No non-fallback WebGPU adapter',
    );
    expect(loadModel).not.toHaveBeenCalled();
    expect(loadTokenizer).not.toHaveBeenCalled();
  });

  it('does not fetch fp16 weights without shader-f16', async () => {
    await expect(
      loadConfiguration('fp16', 'trace', { features: new Set() }),
    ).rejects.toThrow('does not support shader-f16');
    expect(loadModel).not.toHaveBeenCalled();
  });

  it('pins the model and tokenizer and passes strict CPU placement settings', async () => {
    await loadConfiguration('fp32', 'strict', {
      features: new Set(),
      limits: {},
    });
    expect(loadModel).toHaveBeenCalledExactlyOnceWith(
      'onnx-community/Kokoro-82M-v1.0-ONNX',
      expect.objectContaining({
        revision: '1939ad2a8e416c0acfeecc08a694d14ef25f2231',
        dtype: 'fp32',
        device: 'webgpu',
        session_options: {
          executionProviders: ['webgpu'],
          extra: { session: { disable_cpu_ep_fallback: '1' } },
        },
      }),
    );
    expect(loadTokenizer.mock.lastCall[1].revision).toBe(
      loadModel.mock.lastCall[1].revision,
    );
  });
});
