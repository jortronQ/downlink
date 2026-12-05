import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@huggingface/transformers', () => ({
  env: { backends: { onnx: { wasm: {} } } },
}));
vi.mock('kokoro-js', () => ({ KokoroTTS: { from_pretrained: vi.fn() } }));

import { KokoroTTS } from 'kokoro-js';

const postMessage = vi.fn();
const addEventListener = vi.fn();
const briefing = {
  data: { text: 'This is a private briefing.', voice: 'bf_isabella' },
};

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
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
  it('uses one q8 WASM model, ignores overlapping requests and transfers the generated WAV', async () => {
    const [, generate] = addEventListener.mock.calls[0];
    const wav = new ArrayBuffer(64);
    const synthesise = vi.fn().mockResolvedValue({
      audio: new Float32Array(24000),
      sampling_rate: 24000,
      toWav: () => wav,
    });
    KokoroTTS.from_pretrained.mockResolvedValue({ generate: synthesise });

    await Promise.all([generate(briefing), generate(briefing)]);
    await generate({ data: { ...briefing.data, voice: 'af_heart' } });

    expect(KokoroTTS.from_pretrained).toHaveBeenCalledExactlyOnceWith(
      'onnx-community/Kokoro-82M-v1.0-ONNX',
      { device: 'wasm', dtype: 'q8', progress_callback: expect.any(Function) },
    );
    expect(synthesise).toHaveBeenCalledTimes(2);
    expect(synthesise).toHaveBeenLastCalledWith(briefing.data.text, {
      voice: 'af_heart',
    });
    expect(postMessage).toHaveBeenCalledWith({ type: 'model-reused' });
    expect(postMessage).toHaveBeenLastCalledWith(
      { type: 'complete', wav, seconds: 1, elapsed: expect.any(Number) },
      [wav],
    );
  });

  it('does not report a fabricated total for an indeterminate download', async () => {
    const [, generate] = addEventListener.mock.calls[0];
    const file = 'onnx/model_quantized.onnx';
    KokoroTTS.from_pretrained.mockImplementation(
      async (_, { progress_callback }) => {
        progress_callback({ status: 'download', file });
        progress_callback({
          status: 'progress',
          file,
          loaded: 100,
          total: 100,
        });
        progress_callback({
          status: 'progress',
          file: 'tokenizer.json',
          loaded: 40,
          total: 120,
        });
        progress_callback({
          status: 'progress',
          file,
          loaded: 100,
          total: 200,
        });
        progress_callback({ status: 'done', file });
        throw new Error('Initialisation failed');
      },
    );

    await generate(briefing);

    expect(postMessage.mock.calls.flat()).toEqual([
      { type: 'loading' },
      { type: 'download' },
      { type: 'download', loaded: 100, total: 200 },
      { type: 'initialising' },
      { type: 'failed', stage: 'model', name: 'Error' },
    ]);
  });

  it('reports a generation failure without including upstream details or briefing text', async () => {
    const [, generate] = addEventListener.mock.calls[0];
    KokoroTTS.from_pretrained.mockResolvedValue({
      generate: vi.fn().mockRejectedValue(new Error(briefing.data.text)),
    });

    await generate(briefing);

    expect(postMessage).toHaveBeenLastCalledWith({
      type: 'failed',
      stage: 'generation',
      name: 'Error',
    });
  });
});
