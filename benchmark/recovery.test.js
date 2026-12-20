import { describe, expect, it, vi } from 'vitest';
import {
  createPreparationDiagnostic,
  createRecoveryStore,
} from './recovery.js';

const metadata = {
  attemptId: 'attempt',
  build: { version: 'test', workerAsset: '/worker.js' },
  configuration: { backend: 'webgpu', precision: 'fp32' },
};
const now = () => '2026-12-12T00:00:00.000Z';

function harness(storage = new Map()) {
  const update = vi.fn();
  const getStorage = () => ({
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  });
  const store = createRecoveryStore(getStorage, update, now);
  const worker = new EventTarget();
  worker.postMessage = vi.fn();
  worker.terminate = vi.fn();
  const emit = (data) =>
    worker.dispatchEvent(new MessageEvent('message', { data }));
  const createWorker = vi.fn(() => worker);
  const prepareAudio = vi.fn().mockResolvedValue(null);
  const diagnostic = createPreparationDiagnostic({
    store,
    createWorker,
    prepareAudio,
    updateState: vi.fn(),
  });
  return {
    store,
    diagnostic,
    createWorker,
    prepareAudio,
    worker,
    emit,
    storage,
    record: () => update.mock.lastCall[0],
  };
}

describe('benchmark recovery', () => {
  it('recovers interrupted preparation and never launches a worker on reload', () => {
    const first = harness();
    first.diagnostic.prepare(metadata, '/worker.js');
    first.emit({ type: 'worker-ready' });
    first.emit({
      type: 'checkpoint',
      id: 2,
      completed: 'ort-device-created',
      next: 'session-initialisation',
      details: { maxBufferSize: 1000, text: 'never stored' },
    });
    expect(first.worker.postMessage).toHaveBeenLastCalledWith({
      type: 'checkpoint-ack',
      id: 2,
    });
    first.diagnostic.dispose();
    const reloaded = harness(first.storage);
    expect(reloaded.createWorker).not.toHaveBeenCalled();
    expect(reloaded.record()).toMatchObject({
      ...metadata,
      status: 'interrupted',
      lastCompleted: { phase: 'ort-device-created', time: now() },
      next: { phase: 'session-initialisation', time: now() },
    });
    expect(JSON.stringify(reloaded.record())).not.toContain('never stored');
    reloaded.store.clear();
    expect(harness(first.storage).record()).toBeUndefined();
  });

  it('pauses at model ready and runs exactly one explicit generation on the same worker', async () => {
    const h = harness();
    h.diagnostic.prepare(metadata, '/worker.js');
    h.emit({ type: 'worker-ready' });
    h.emit({ type: 'model-ready' });
    expect(h.record().status).toBe('ready');
    expect(h.worker.postMessage).toHaveBeenCalledExactlyOnceWith({
      type: 'prepare-only',
    });
    h.diagnostic.generate('short fixture content', 'af_heart');
    h.diagnostic.generate('ignored overlapping content', 'af_heart');
    expect(h.createWorker).toHaveBeenCalledTimes(1);
    expect(h.worker.postMessage).toHaveBeenCalledTimes(2);
    expect(h.worker.postMessage).toHaveBeenLastCalledWith({
      type: 'diagnostic-generate',
      text: 'short fixture content',
      voice: 'af_heart',
    });
    const wav = new ArrayBuffer(12);
    h.emit({ type: 'complete', wav });
    await Promise.resolve();
    expect(h.prepareAudio).toHaveBeenCalledExactlyOnceWith(
      wav,
      expect.any(AbortSignal),
    );
    expect(h.record()).toMatchObject({
      status: 'completed',
      lastCompleted: { phase: 'audio-playable' },
      next: null,
    });
    expect(JSON.stringify(h.record())).not.toContain('short fixture content');
    expect(h.worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('recovers an interrupted inference without preserving text or auto-retrying', () => {
    const h = harness();
    h.diagnostic.prepare(metadata, '/worker.js');
    h.emit({ type: 'worker-ready' });
    h.emit({ type: 'model-ready' });
    h.diagnostic.generate('not in storage', 'af_heart');
    h.emit({
      type: 'checkpoint',
      id: 4,
      completed: 'input-and-narrator-prepared',
      next: 'inference',
    });
    h.diagnostic.dispose();
    const reloaded = harness(h.storage);
    expect(reloaded.record()).toMatchObject({
      status: 'interrupted',
      next: { phase: 'inference' },
    });
    expect(JSON.stringify(reloaded.record())).not.toContain('not in storage');
    expect(reloaded.createWorker).not.toHaveBeenCalled();
  });

  it.each(['storage unavailable', 'write failure'])(
    'keeps an in-memory checkpoint on %s',
    (failure) => {
      const update = vi.fn();
      const store = createRecoveryStore(
        () => {
          if (failure === 'storage unavailable') throw Error(failure);
          return {
            getItem: () => null,
            setItem: () => {
              throw Error(failure);
            },
          };
        },
        update,
        now,
      );
      store.begin(metadata);
      store.mark('worker-ready', 'model-loading');
      expect(update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          lastCompleted: { phase: 'worker-ready', time: now() },
        }),
        false,
      );
      expect(JSON.stringify(update.mock.lastCall)).not.toContain(failure);
    },
  );
});
