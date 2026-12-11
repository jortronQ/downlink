import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@huggingface/transformers', () => ({
  env: {
    backends: { onnx: { wasm: {} } },
    useBrowserCache: true,
    remoteHost: 'https://huggingface.co/',
    remotePathTemplate: '{model}/resolve/{revision}/',
  },
}));
vi.mock('kokoro-js', () => ({ KokoroTTS: { from_pretrained: vi.fn() } }));

import { KokoroTTS } from 'kokoro-js';

const postMessage = vi.fn();
const addEventListener = vi.fn();
const modelFiles = [
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'onnx/model_quantized.onnx',
];
const briefing = {
  data: { text: 'This is a private briefing.', voice: 'bf_isabella' },
};

function mockSpeechModel(tokenCount = () => 20) {
  const wav = new ArrayBuffer(64);
  const infer = vi.fn().mockResolvedValue({
    audio: new Float32Array(24000),
    sampling_rate: 24000,
    toWav: () => wav,
  });
  const loaded = {
    tokenizer: vi.fn((text) => ({
      input_ids: { dims: [1, tokenCount(text)] },
    })),
    generate: vi.fn(async function (text, options) {
      const { input_ids } = this.tokenizer(text, { truncation: true });
      return infer(input_ids, options);
    }),
  };
  KokoroTTS.from_pretrained.mockResolvedValue(loaded);
  return { loaded, infer, wav };
}

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal('caches', undefined);
  vi.stubGlobal('self', {
    location: { href: 'https://example.org/downlink/assets/worker.js' },
    addEventListener,
    postMessage,
  });
  await import('./speech-worker.js');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('speech worker', () => {
  it('prepares without synthesising and reuses the model for diagnostic generation', async () => {
    const { startSpeechWorker } = await import('./speech-worker-core.js');
    const checkpoint = vi.fn().mockResolvedValue(undefined);
    const { infer } = mockSpeechModel();
    startSpeechWorker({ checkpoint });
    const [, request] = addEventListener.mock.calls
      .filter(([event]) => event === 'message')
      .at(-1);

    await request({ data: { type: 'prepare-only' } });
    expect(postMessage).toHaveBeenCalledWith({ type: 'model-ready' });
    expect(infer).not.toHaveBeenCalled();
    await request({ data: { ...briefing.data, type: 'diagnostic-generate' } });
    expect(KokoroTTS.from_pretrained).toHaveBeenCalledTimes(1);
    expect(infer).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({ type: 'model-reused' });
    expect(checkpoint).toHaveBeenCalledWith(
      'synthesis-returned',
      'wav-encoding',
    );
  });

  it('uses one q8 WASM model, ignores overlapping requests and transfers the generated WAV', async () => {
    const [, generate] = addEventListener.mock.calls[0];
    const { loaded, wav } = mockSpeechModel();

    await Promise.all([generate(briefing), generate(briefing)]);
    await generate({ data: { ...briefing.data, voice: 'af_heart' } });

    expect(KokoroTTS.from_pretrained).toHaveBeenCalledExactlyOnceWith(
      'onnx-community/Kokoro-82M-v1.0-ONNX',
      { device: 'wasm', dtype: 'q8', progress_callback: expect.any(Function) },
    );
    expect(loaded.generate).toHaveBeenCalledTimes(2);
    expect(loaded.generate).toHaveBeenLastCalledWith(briefing.data.text, {
      voice: 'af_heart',
    });
    expect(postMessage).toHaveBeenCalledWith({ type: 'model-reused' });
    expect(postMessage).toHaveBeenLastCalledWith(
      { type: 'complete', wav, seconds: 1, elapsed: expect.any(Number) },
      [wav],
    );
  });

  it('inspects the named stores without reporting a Cache Storage entry as a confirmed read', async () => {
    const [, generate] = addEventListener.mock.calls[0];
    const match = vi.fn().mockResolvedValue({});
    vi.stubGlobal('caches', { match });
    mockSpeechModel();

    await generate(briefing);

    const base =
      'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/';
    for (const file of modelFiles) {
      expect(match).toHaveBeenCalledWith(base + file, {
        cacheName: 'transformers-cache',
      });
    }
    expect(match).toHaveBeenCalledWith(base + 'voices/bf_isabella.bin', {
      cacheName: 'kokoro-voices',
    });
    expect(postMessage).toHaveBeenCalledWith({
      type: 'diagnostic',
      message: expect.stringContaining('onnx/model_quantized.onnx present'),
    });
    expect(postMessage).toHaveBeenCalledWith({
      type: 'diagnostic',
      message: 'Narrator asset: no resource timing available',
    });
  });

  it('checks narrator caches only on first use and keeps one model across narrator switches', async () => {
    const [, generate] = addEventListener.mock.calls[0];
    const match = vi.fn().mockResolvedValue({});
    vi.stubGlobal('caches', { match });
    const { infer } = mockSpeechModel();

    for (const voice of ['am_onyx', 'bm_daniel', 'am_onyx']) {
      await generate({ data: { ...briefing.data, voice } });
    }
    expect(KokoroTTS.from_pretrained).toHaveBeenCalledOnce();
    expect(infer.mock.calls.map(([, { voice }]) => voice)).toEqual([
      'am_onyx',
      'bm_daniel',
      'am_onyx',
    ]);
    const checked = match.mock.calls
      .filter(([, { cacheName }]) => cacheName === 'kokoro-voices')
      .map(([url]) => url.split('/').at(-1));
    expect(checked).toEqual([
      'am_onyx.bin',
      'am_onyx.bin',
      'bm_daniel.bin',
      'bm_daniel.bin',
    ]);
    expect(postMessage).toHaveBeenCalledWith({
      type: 'diagnostic',
      message:
        'Reusing narrator data in the live worker: Onyx · American English',
    });
  });

  it('rejects unknown narrator IDs before loading the model or checking caches', async () => {
    const [, generate] = addEventListener.mock.calls[0];
    const match = vi.fn();
    vi.stubGlobal('caches', { match });
    await generate({ data: { ...briefing.data, voice: 'af_bella' } });
    expect(KokoroTTS.from_pretrained).not.toHaveBeenCalled();
    expect(match).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenLastCalledWith({
      type: 'failed',
      stage: 'invalid-narrator',
    });
  });

  it('does not treat library download callbacks as evidence of a transfer or finished model retrieval', async () => {
    const [, generate] = addEventListener.mock.calls[0];
    const file = 'onnx/model_quantized.onnx';
    KokoroTTS.from_pretrained.mockImplementation(
      async (_, { progress_callback }) => {
        progress_callback({ status: 'initiate', file });
        progress_callback({ status: 'download', file });
        progress_callback({
          status: 'progress',
          file,
          loaded: 100,
          total: 200,
        });
        progress_callback({ status: 'done', file });
        throw new Error('Another required file failed');
      },
    );

    await generate(briefing);

    expect(postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'download' }),
    );
    expect(postMessage).not.toHaveBeenCalledWith({ type: 'finishing-model' });
    expect(postMessage).toHaveBeenLastCalledWith({
      type: 'failed',
      stage: 'model-assets',
    });
  });

  it('reports initialisation failure after all asset reads, even when storage inspection is denied', async () => {
    const [, generate] = addEventListener.mock.calls[0];
    vi.stubGlobal('caches', {
      match: vi.fn().mockRejectedValue(new Error('Storage denied')),
    });
    KokoroTTS.from_pretrained.mockImplementation(
      async (_, { progress_callback }) => {
        for (const file of modelFiles) {
          progress_callback({ status: 'initiate', file });
          progress_callback({ status: 'done', file });
        }
        throw new Error('Initialisation failed');
      },
    );

    await generate(briefing);

    expect(postMessage).toHaveBeenCalledWith({
      type: 'diagnostic',
      message:
        'Model Cache Storage (before preparation): unavailable to inspect',
    });
    expect(postMessage).toHaveBeenCalledWith({ type: 'finishing-model' });
    expect(postMessage).toHaveBeenLastCalledWith({
      type: 'failed',
      stage: 'model-initialisation',
    });
  });

  it('signals readiness before accepting text and reports message deserialisation failure separately', () => {
    const [, messageError] = addEventListener.mock.calls.find(
      ([type]) => type === 'messageerror',
    );
    expect(postMessage).toHaveBeenCalledExactlyOnceWith({
      type: 'worker-ready',
      wasm: expect.any(Boolean),
      simd: expect.any(Boolean),
      webgpu: expect.any(Boolean),
    });

    messageError();

    expect(postMessage).toHaveBeenLastCalledWith({
      type: 'failed',
      stage: 'request-message',
    });
  });

  it('reports a generation failure without including upstream details or briefing text', async () => {
    const [, generate] = addEventListener.mock.calls[0];
    const { infer } = mockSpeechModel();
    infer.mockRejectedValue(new Error(briefing.data.text));

    await generate(briefing);

    expect(postMessage).toHaveBeenLastCalledWith({
      type: 'failed',
      stage: 'first-voice-generation',
    });
    expect(JSON.stringify(postMessage.mock.calls)).not.toContain(
      briefing.data.text,
    );
  });

  it('rejects over-budget input before inference and accepts an edited retry in the same worker', async () => {
    const [, generate] = addEventListener.mock.calls[0];
    const { infer, wav } = mockSpeechModel((text) =>
      text === briefing.data.text ? 531 : 512,
    );
    await generate(briefing);
    expect(infer).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenLastCalledWith({
      type: 'input-rejected',
      inputTokens: { tokenCount: 531, tokenLimit: 512 },
    });
    expect(JSON.stringify(postMessage.mock.calls)).not.toContain(
      briefing.data.text,
    );

    await generate({ data: { ...briefing.data, text: 'Shorter.' } });
    expect(KokoroTTS.from_pretrained).toHaveBeenCalledOnce();
    expect(infer).toHaveBeenCalledExactlyOnceWith(
      { dims: [1, 512] },
      { voice: briefing.data.voice },
    );
    expect(postMessage).toHaveBeenCalledWith({
      type: 'input-accepted',
      inputTokens: { tokenCount: 512, tokenLimit: 512 },
    });
    expect(postMessage).toHaveBeenLastCalledWith(
      { type: 'complete', wav, seconds: 1, elapsed: expect.any(Number) },
      [wav],
    );
  });
});
