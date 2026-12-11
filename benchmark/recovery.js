const key = 'downlink-benchmark-recovery-v1';
const activeStates = ['preparing', 'ready', 'generating'];

export function createRecoveryStore(
  getStorage,
  update,
  now = () => new Date().toISOString(),
) {
  let record;
  let durable = true;
  try {
    const saved = JSON.parse(getStorage().getItem(key));
    if (saved?.schemaVersion === 1) {
      record = activeStates.includes(saved.status)
        ? { ...saved, status: 'interrupted' }
        : saved;
    }
  } catch {
    durable = false;
  }

  function save() {
    try {
      getStorage().setItem(key, JSON.stringify(record));
      durable = true;
    } catch {
      durable = false;
    }
    update(record, durable);
  }

  update(record, durable);
  return {
    begin({ attemptId, build, configuration, cacheCondition, browser }) {
      const time = now();
      record = {
        schemaVersion: 1,
        attemptId,
        build,
        configuration,
        cacheCondition,
        browser,
        mode: 'preparation-and-single-generation-untraced',
        status: 'preparing',
        startedAt: time,
        updatedAt: time,
        lastCompleted: null,
        next: { phase: 'worker-initialisation', time },
      };
      save();
    },
    mark(
      completed,
      next,
      { status, weightCache, limits, weightsRead, failure } = {},
    ) {
      const time = now();
      record = {
        ...record,
        updatedAt: time,
        ...(completed && { lastCompleted: { phase: completed, time } }),
        ...(next !== undefined && {
          next: next ? { phase: next, time } : null,
        }),
        ...(status && { status }),
        ...(weightCache && { weightCache }),
        ...(limits && { deviceLimits: limits }),
        ...(weightsRead && { weightsReadAt: time }),
        ...(failure && { failure }),
      };
      save();
    },
    clear() {
      try {
        getStorage().removeItem(key);
        durable = true;
      } catch {
        durable = false;
      }
      record = undefined;
      update(record, durable);
    },
  };
}

export function createPreparationDiagnostic({
  store,
  createWorker,
  prepareAudio,
  updateState,
  timeoutMs = 300_000,
}) {
  let attempt;
  let state = 'idle';
  let timer;
  const phases = new Set([
    'model-cache-checked',
    'model-loading',
    'adapter-request',
    'adapter-ready',
    'weight-retrieval-and-session-setup',
    'ort-device-request',
    'ort-device-created',
    'session-initialisation',
    'narrator-cache-checked',
    'input-and-narrator-preparation',
    'input-and-narrator-prepared',
    'inference',
    'inference-returned',
    'synthesis-output',
    'synthesis-returned',
    'wav-encoding',
  ]);

  function setState(next) {
    state = next;
    updateState(next);
  }

  function release() {
    clearTimeout(timer);
    attempt?.abort.abort();
    attempt?.worker.terminate();
    attempt = undefined;
  }

  function finish(status, failure) {
    if (state === 'idle') return;
    store.mark(
      status === 'completed' ? 'audio-playable' : null,
      status === 'completed' ? null : undefined,
      { status, failure },
    );
    release();
    setState('idle');
  }

  function waitForStep() {
    clearTimeout(timer);
    timer = setTimeout(() => finish('failed', 'diagnostic-timeout'), timeoutMs);
  }

  function receiveCheckpoint(worker, { id, completed, next, details }) {
    if ((completed !== null && !phases.has(completed)) || !phases.has(next))
      return;
    const weightCache = ['present', 'not found', 'unknown'].includes(
      details?.weightCache,
    )
      ? details.weightCache
      : undefined;
    const maxBufferSize = Number.isSafeInteger(details?.maxBufferSize)
      ? details.maxBufferSize
      : null;
    const maxStorageBufferBindingSize = Number.isSafeInteger(
      details?.maxStorageBufferBindingSize,
    )
      ? details.maxStorageBufferBindingSize
      : null;
    store.mark(completed, next, {
      weightCache,
      limits:
        completed === 'ort-device-created'
          ? { maxBufferSize, maxStorageBufferBindingSize }
          : undefined,
    });
    // Acknowledges the write attempt even when the browser denies storage.
    worker.postMessage({ type: 'checkpoint-ack', id });
  }

  async function receive(worker, data) {
    if (attempt?.worker !== worker) return;
    switch (data.type) {
      case 'worker-ready':
        store.mark('worker-ready', 'model-cache-check');
        worker.postMessage({ type: 'prepare-only' });
        break;
      case 'checkpoint':
        receiveCheckpoint(worker, data);
        break;
      case 'weights-read':
        store.mark('weight-read-observed', undefined, { weightsRead: true });
        break;
      case 'model-ready':
        clearTimeout(timer);
        store.mark('model-ready', null, { status: 'ready' });
        setState('ready');
        break;
      case 'complete': {
        store.mark('wav-received', 'audio-preparation');
        const failure = await prepareAudio(data.wav, attempt.abort.signal);
        if (attempt?.worker !== worker) return;
        finish(
          failure ? 'failed' : 'completed',
          failure ? 'audio-not-playable' : undefined,
        );
        break;
      }
      case 'device-lost':
        finish(
          'failed',
          data.reason === 'destroyed'
            ? 'ort-device-lost-destroyed'
            : 'ort-device-lost',
        );
        break;
      case 'input-rejected':
        finish('failed', 'input-rejected');
        break;
      case 'input-accepted':
        // An observation, not a pause: Kokoro can already be retrieving the voice.
        store.mark('input-prepared', 'narrator-preparation');
        break;
      case 'failed':
        finish('failed', 'worker-reported-failure');
        break;
    }
  }

  return {
    prepare(metadata, url) {
      if (state !== 'idle') return;
      store.begin(metadata);
      setState('preparing');
      try {
        const worker = createWorker(url);
        attempt = { worker, abort: new AbortController() };
        worker.addEventListener('message', ({ data }) => {
          receive(worker, data).catch(() => {
            if (attempt?.worker === worker)
              finish('failed', 'diagnostic-message-failure');
          });
        });
        for (const name of ['error', 'messageerror']) {
          worker.addEventListener(name, () => {
            if (attempt?.worker === worker)
              finish('failed', 'worker-communication-failure');
          });
        }
        waitForStep();
      } catch {
        finish('failed', 'worker-start-failure');
      }
    },
    generate(text, voice) {
      if (state !== 'ready') return;
      store.mark(null, 'narrator-cache-check', { status: 'generating' });
      setState('generating');
      waitForStep();
      try {
        attempt.worker.postMessage({
          type: 'diagnostic-generate',
          text,
          voice,
        });
      } catch {
        finish('failed', 'worker-send-failure');
      }
    },
    stop() {
      finish('stopped');
    },
    dispose: release,
  };
}
